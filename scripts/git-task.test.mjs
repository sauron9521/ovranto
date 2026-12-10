import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  finishTask,
  parseTaskArgs,
  publishTask,
  startTask,
  updatePublishedTask,
} from './git-task.mjs';

const repo = 'owner/ovranto';
function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-git-task-'));
  const origin = join(dir, 'origin');
  const cwd = join(dir, 'local');
  const path = join(dir, 'task space');
  const bodyFile = join(dir, 'pr.md');
  const name = 'feat/example';
  const git = (at, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  try {
    git(dir, 'init', '--bare', '-b', 'main', origin);
    git(dir, 'clone', origin, cwd);
    git(cwd, 'commit', '--allow-empty', '-m', 'base');
    git(cwd, 'push', '-u', 'origin', 'main');
    const base = git(cwd, 'rev-parse', 'HEAD');
    writeFileSync(bodyFile, 'Summary and validation');
    callback({ cwd, dir, origin, path, bodyFile, name, git, base, getRepository: () => repo });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function task(f) {
  startTask({ ...f, apply: true });
  f.git(f.path, 'commit', '--allow-empty', '-m', 'task');
  return { ...f, cwd: f.path, title: 'feat: example', sha: f.git(f.path, 'rev-parse', 'HEAD') };
}

test('start plan is read-only; apply isolates task from dirty primary checkout', () =>
  fixture((f) => {
    writeFileSync(join(f.cwd, 'keep'), 'local');
    assert.equal(startTask(f).action, 'start-plan');
    assert.equal(existsSync(f.path), false);
    assert.equal(startTask({ ...f, apply: true }).base, f.base);
    assert.equal(f.git(f.path, 'branch', '--show-current'), f.name);
    assert.equal(f.git(f.path, 'rev-parse', 'HEAD'), f.base);
    assert.equal(readFileSync(join(f.cwd, 'keep'), 'utf8'), 'local');
    assert.throws(() => startTask(f));
  }));

test('start refuses stale origin main, existing refs and invalid paths/names', () =>
  fixture((f) => {
    assert.throws(() => startTask({ ...f, name: 'main' }));
    assert.throws(() => startTask({ ...f, path: 'relative' }));
    f.git(f.cwd, 'branch', f.name);
    assert.throws(() => startTask(f), /exists/);
    f.git(f.cwd, 'branch', '-d', f.name);
    f.git(f.cwd, 'commit', '--allow-empty', '-m', 'next main');
    f.git(f.cwd, 'push', 'origin', 'main');
    f.git(f.cwd, 'update-ref', 'refs/remotes/origin/main', f.base);
    assert.throws(() => startTask(f), /stale/);
    assert.equal(existsSync(f.path), false);
  }));

test('publish plan does not push; apply runs the actual pre-push hook before creating PR', () =>
  fixture((f) => {
    const t = task(f);
    const calls = [];
    const github = (_cwd, args) => {
      calls.push(args);
      if (args[1] === 'list') return '[]';
      assert.equal(args[1], 'create');
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/' + f.name), t.sha);
      return 'https://github.com/owner/ovranto/pull/1';
    };
    assert.equal(publishTask({ ...t, github }).action, 'publish-plan');
    assert.throws(() => f.git(f.origin, 'rev-parse', '--verify', 'refs/heads/' + f.name));
    const hook = join(f.cwd, '.git', 'hooks', 'pre-push');
    assert.throws(() => publishTask({ ...t, github, apply: true }));
    writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    chmodSync(hook, 0o755);
    assert.throws(() => publishTask({ ...t, github, apply: true }));
    assert.throws(() => f.git(f.origin, 'rev-parse', '--verify', 'refs/heads/' + f.name));
    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    const result = publishTask({ ...t, github, apply: true });
    assert.equal(result.action, 'published');
    assert.equal(calls.filter((args) => args[1] === 'create').length, 1);
  }));

test('exact already-open PR is idempotent; different or fork PR is blocked', () =>
  fixture((f) => {
    const t = task(f);
    f.git(f.path, 'push', 'origin', f.name);
    const pr = {
      number: 1,
      state: 'OPEN',
      headRefName: f.name,
      headRefOid: t.sha,
      baseRefName: 'main',
      headRepository: { nameWithOwner: repo },
    };
    const github = () => JSON.stringify([pr]);
    assert.equal(publishTask({ ...t, github, apply: true }).action, 'already-open');
    assert.throws(
      () =>
        publishTask({
          ...t,
          github: () =>
            JSON.stringify([{ ...pr, headRepository: { nameWithOwner: 'fork/ovranto' } }]),
        }),
      /open PR/,
    );
    f.git(f.path, 'commit', '--allow-empty', '-m', 'more');
    assert.throws(() => publishTask({ ...t, github: () => '[]' }), /different tip/);
  }));

test('dirty or stale task publication is blocked before any push', () =>
  fixture((f) => {
    const t = task(f);
    const github = () => '[]';
    writeFileSync(join(f.path, 'keep'), 'dirty');
    assert.throws(() => publishTask({ ...t, github }), /local changes/);
    rmSync(join(f.path, 'keep'));
    f.git(f.cwd, 'commit', '--allow-empty', '-m', 'new main');
    f.git(f.cwd, 'push', 'origin', 'main');
    assert.throws(() => publishTask({ ...t, github }), /verified current main/);
  }));

test('finish verifies merged evidence, reports registered worktrees and never deletes', () =>
  fixture((f) => {
    const t = task(f);
    f.git(f.cwd, 'merge', '--ff-only', f.name);
    f.git(f.cwd, 'push', 'origin', 'main');
    const pr = {
      number: 1,
      state: 'MERGED',
      headRefName: f.name,
      headRefOid: t.sha,
      baseRefName: 'main',
      headRepository: { nameWithOwner: repo },
      mergeCommit: { oid: t.sha },
    };
    const github = (_cwd, args) => JSON.stringify(args[1] === 'view' ? pr : []);
    const report = finishTask({ ...f, number: 1, github });
    assert.deepEqual(report.blockers, ['registered-worktrees']);
    assert.equal(existsSync(f.path), true);
    assert.equal(f.git(f.cwd, 'rev-parse', f.name), t.sha);
    for (const change of [
      { state: 'CLOSED' },
      { baseRefName: 'other' },
      { headRepository: { nameWithOwner: 'fork/ovranto' } },
    ]) {
      assert.throws(
        () => finishTask({ ...f, number: 1, github: () => JSON.stringify({ ...pr, ...change }) }),
        /verified/,
      );
    }
  }));

test('parser rejects mutation flags for finish and force flags everywhere', () => {
  assert.equal(
    parseTaskArgs(['start', '--branch', 'feat/example', '--path', '/tmp/task']).apply,
    false,
  );
  assert.equal(
    parseTaskArgs(['pr', '--title', 'feat: example', '--body-file', '/tmp/body', '--apply']).apply,
    true,
  );
  assert.throws(() => parseTaskArgs(['finish', '--number', '1', '--apply']));
  assert.throws(() => parseTaskArgs(['pr', '--force']));
  assert.throws(() => parseTaskArgs(['start', '--branch', 'feat/a', '--branch', 'feat/b']));
});

function updateFixture(f) {
  const t = task(f);
  f.git(f.path, 'push', 'origin', f.name);
  const expectedHead = t.sha;
  writeFileSync(join(f.path, 'allowed.md'), 'new revision');
  f.git(f.path, 'add', 'allowed.md');
  f.git(f.path, 'commit', '-m', 'revision');
  const head = f.git(f.path, 'rev-parse', 'HEAD');
  const registeredTask = {
    status: 'pr-open',
    prNumber: 1,
    branch: f.name,
    headSha: expectedHead,
    scopes: ['allowed.md'],
  };
  const github = (_cwd, args) => {
    assert.equal(args[1], 'list');
    return JSON.stringify([
      {
        number: 1,
        state: 'OPEN',
        headRefName: f.name,
        headRefOid: f.git(f.origin, 'rev-parse', 'refs/heads/' + f.name),
        baseRefName: 'main',
        headRepository: { nameWithOwner: repo },
        url: 'https://github.com/owner/ovranto/pull/1',
      },
    ]);
  };
  return { ...t, expectedHead, head, registeredTask, github };
}

test('registered PR update plans, runs hook, pushes fast-forward and permits exact retry', () =>
  fixture((f) => {
    const u = updateFixture(f);
    const remote = () => f.git(f.origin, 'rev-parse', 'refs/heads/' + f.name);
    assert.equal(updatePublishedTask(u).action, 'update-plan');
    assert.equal(remote(), u.expectedHead);
    const hook = join(f.cwd, '.git', 'hooks', 'pre-push');
    writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    chmodSync(hook, 0o755);
    assert.throws(() => updatePublishedTask({ ...u, apply: true }));
    assert.equal(remote(), u.expectedHead);
    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    assert.equal(updatePublishedTask({ ...u, apply: true }).action, 'updated-remote');
    assert.equal(remote(), u.head);
    assert.equal(updatePublishedTask({ ...u, apply: true }).action, 'already-updated');
    assert.equal(u.registeredTask.headSha, u.expectedHead);
  }));

test('registered PR update rejects stale identity, changed remote, wrong PR and out-of-scope diff', () =>
  fixture((f) => {
    const u = updateFixture(f);
    assert.throws(
      () => updatePublishedTask({ ...u, registeredTask: undefined }),
      /recorded open PR/,
    );
    assert.throws(() => updatePublishedTask({ ...u, expectedHead: f.base }), /recorded open PR/);
    for (const change of [
      { number: 2 },
      { state: 'CLOSED' },
      { baseRefName: 'other' },
      { headRepository: { nameWithOwner: 'fork/ovranto' } },
      { headRefOid: f.base },
    ]) {
      const github = (...args) =>
        JSON.stringify(JSON.parse(u.github(...args)).map((pr) => ({ ...pr, ...change })));
      assert.throws(() => updatePublishedTask({ ...u, github, apply: true }), /differs/);
    }
    assert.throws(() => updatePublishedTask({ ...u, github: () => '[]' }), /differs/);
    assert.throws(
      () =>
        updatePublishedTask({
          ...u,
          registeredTask: { ...u.registeredTask, scopes: ['other.md'] },
        }),
      /outside registered scope/,
    );
    f.git(f.path, 'reset', '--hard', f.base);
    f.git(f.path, 'commit', '--allow-empty', '-m', 'rewritten history');
    assert.throws(() => updatePublishedTask(u), /fast-forward/);
    assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/' + f.name), u.expectedHead);
  }));

test('PR update flags require an explicit previous SHA and forbid creation flags', () => {
  const sha = 'a'.repeat(40);
  assert.deepEqual(parseTaskArgs(['pr', '--update', '--expected-head', sha]), {
    action: 'update-pr',
    expectedHead: sha,
    apply: false,
  });
  for (const args of [
    ['pr', '--update'],
    ['pr', '--expected-head', sha],
    ['pr', '--update', '--expected-head', sha, '--title', 'other'],
    ['pr', '--update', '--expected-head', 'abc'],
    ['pr', '--update', '--force'],
  ])
    assert.throws(() => parseTaskArgs(args));
});

test('resume rejects missing claim, unknown remote, prior PR history, stale base and out-of-scope changes', () =>
  fixture((f) => {
    const t = task(f);
    f.git(f.path, 'push', 'origin', f.name);
    f.git(f.cwd, 'commit', '--allow-empty', '-m', 'new main');
    f.git(f.cwd, 'push', 'origin', 'main');
    const registeredTask = {
      status: 'active',
      prNumber: null,
      branch: f.name,
      headSha: t.sha,
      scopes: ['allowed.md'],
    };
    const u = { ...t, registeredTask, resumeExpectedHead: t.sha, github: () => '[]' };
    assert.throws(() => publishTask(u), /verified current main/);
    f.git(f.path, 'merge', '--no-edit', 'origin/main');
    assert.equal(publishTask(u).action, 'resume-publication-plan');
    assert.throws(() => publishTask({ ...u, registeredTask: undefined }), /active claim/);
    assert.throws(() => publishTask({ ...u, resumeExpectedHead: f.base }), /active claim/);
    assert.throws(
      () =>
        publishTask({
          ...u,
          github: () => JSON.stringify([{ state: 'CLOSED', headRefName: f.name }]),
        }),
      /prior PR history/,
    );
    writeFileSync(join(f.path, 'outside.md'), 'outside');
    f.git(f.path, 'add', 'outside.md');
    f.git(f.path, 'commit', '-m', 'outside claim');
    assert.throws(() => publishTask(u), /outside registered scope/);
    assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/' + f.name), t.sha);
    f.git(f.path, 'revert', '--no-edit', 'HEAD');
    f.git(f.cwd, 'push', 'origin', '--delete', f.name);
    assert.throws(() => publishTask(u), /absent during resume/);
  }));

test('partial publication resume flags are explicit and mutually exclusive with open PR update', () => {
  const sha = 'a'.repeat(40);
  const args = [
    'pr',
    '--resume-published',
    '--expected-head',
    sha,
    '--title',
    'fix: example',
    '--body-file',
    '/tmp/body',
  ];
  assert.deepEqual(parseTaskArgs(args), {
    action: 'resume-publication',
    resumeExpectedHead: sha,
    title: 'fix: example',
    bodyFile: '/tmp/body',
    apply: false,
  });
  assert.throws(() => parseTaskArgs([...args, '--update']));
  assert.throws(() => parseTaskArgs(['pr', '--resume-published', '--expected-head', sha]));
});
