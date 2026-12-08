import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { parseChildArgs, runStackChild } from './agent-stack-child.mjs';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { withGitGuard } from './agent-git-guard.mjs';
import { readRegistry, registerTask, updateTask } from './agent-registry.mjs';

const repo = 'owner/ovranto';
const linux = test.skipIf(process.platform !== 'linux');
function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-stack-child-'));
  const origin = join(dir, 'origin'),
    cwd = join(dir, 'main'),
    rootPath = join(dir, 'root'),
    path = join(dir, 'child');
  const git = (at, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  const commit = (at, file, content) => {
    writeFileSync(join(at, file), content);
    git(at, 'add', file);
    git(at, 'commit', '-m', 'change ' + file);
    return git(at, 'rev-parse', 'HEAD');
  };
  try {
    git(dir, 'init', '--bare', '-b', 'main', origin);
    git(dir, 'clone', origin, cwd);
    git(cwd, 'config', 'user.name', 'Test');
    git(cwd, 'config', 'user.email', 'test@example.invalid');
    mkdirSync(join(cwd, 'module'));
    const base = commit(cwd, 'module/base.txt', 'base');
    git(cwd, 'push', '-u', 'origin', 'main');
    git(cwd, 'worktree', 'add', '-b', 'feat/root', rootPath, base);
    const rootHead = commit(rootPath, 'module/root.txt', 'root');
    git(rootPath, 'push', 'origin', 'feat/root');
    const rootPr = {
      number: 1,
      state: 'OPEN',
      isDraft: true,
      headRefName: 'feat/root',
      headRefOid: rootHead,
      headRepository: { nameWithOwner: repo },
      baseRefName: 'main',
      url: 'https://github.com/owner/ovranto/pull/1',
    };
    const rows = [rootPr];
    const registered = registerTask({
      cwd,
      expectedRevision: null,
      task: {
        id: 'root-task',
        owner: 'stack-agent',
        title: 'Root',
        scopes: ['module'],
        branch: 'feat/root',
        worktree: rootPath,
        baseSha: base,
        issueNumber: 1,
        dependencies: [],
      },
    });
    const active = updateTask({
      cwd,
      expectedRevision: registered.revision,
      id: 'root-task',
      owner: 'stack-agent',
      changes: { status: 'active', headSha: rootHead },
    });
    const published = updateTask({
      cwd,
      expectedRevision: active.revision,
      id: 'root-task',
      owner: 'stack-agent',
      changes: { status: 'pr-open', prNumber: 1 },
    });
    const bodyFile = join(dir, 'body.md');
    writeFileSync(bodyFile, 'Test draft description');
    const hookDir = join(dir, 'hooks'),
      log = join(dir, 'hook-log');
    mkdirSync(hookDir);
    writeFileSync(join(hookDir, 'pre-push'), '#!/bin/sh\nprintf "push\\n" >> "' + log + '"\n');
    chmodSync(join(hookDir, 'pre-push'), 0o755);
    git(cwd, 'config', 'core.hooksPath', hookDir);
    let failCreation = false;
    const github = (_at, args) => {
      const flag = (key) => args[args.indexOf(key) + 1];
      if (args[1] === 'view') return JSON.stringify(rows.find((r) => r.number === Number(args[2])));
      if (args[1] === 'list')
        return JSON.stringify(
          rows.filter(
            (r) =>
              (!args.includes('--head') || r.headRefName === flag('--head')) &&
              (flag('--state') === 'all' || r.state === 'OPEN'),
          ),
        );
      if (args[1] === 'create') {
        assert.ok(args.includes('--draft'));
        assert.equal(flag('--base'), 'feat/root');
        assert.equal(flag('--head'), 'feat/child');
        if (failCreation) throw new Error('simulated create failure');
        rows.push({
          number: 2,
          state: 'OPEN',
          isDraft: true,
          headRefName: 'feat/child',
          headRefOid: git(origin, 'rev-parse', 'refs/heads/feat/child'),
          headRepository: { nameWithOwner: repo },
          baseRefName: 'feat/root',
          url: 'https://github.com/owner/ovranto/pull/2',
        });
        return rows.at(-1).url;
      }
      throw new Error('unexpected gh request');
    };
    const common = {
      parentId: 'root-task',
      owner: 'stack-agent',
      id: 'child-task',
      parentHead: rootHead,
    };
    const reserve = { ...common, action: 'reserve', branch: 'feat/child', path, title: 'Child' };
    const start = { ...common, action: 'start' };
    const publish = (head) => ({ ...common, action: 'publish', head, title: 'Child', bodyFile });
    const run = (args, options = {}) =>
      runStackChild(args, { cwd, github, getRepository: () => repo, ...options });
    const apply = (args, options = {}) => {
      const plan = run(args, options);
      return run({ ...args, apply: true, reviewed: true, revision: plan.revision }, options);
    };
    callback({
      dir,
      cwd,
      origin,
      rootPath,
      path,
      base,
      rootHead,
      rootPr,
      rows,
      published,
      git,
      commit,
      common,
      reserve,
      start,
      publish,
      run,
      apply,
      log,
      failCreate: (value) => {
        failCreation = value;
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

linux('reserves, isolates and publishes a draft while ordinary guards stay closed', () =>
  fixture((f) => {
    const before = f.git(f.cwd, 'show-ref');
    const plan = f.run(f.reserve);
    assert.equal(plan.action, 'reserve-plan');
    assert.equal(f.git(f.cwd, 'show-ref'), before);
    assert.equal(existsSync(f.path), false);
    const reserved = f.apply(f.reserve);
    assert.equal(reserved.child.status, 'planned');
    assert.deepEqual(reserved.child.scopes, ['module']);
    assert.deepEqual(reserved.child.dependencies, ['root-task']);
    assert.equal(reserved.child.baseSha, f.rootHead);
    for (const task of readRegistry({ cwd: f.cwd }).state.tasks)
      assert.equal(inspectTaskConflicts({ cwd: f.cwd, proposal: task }).status, 'blocked');
    assert.throws(
      () =>
        withGitGuard(
          {
            cwd: f.cwd,
            action: 'start',
            name: 'feat/child',
            path: f.path,
            identity: { id: 'child-task', owner: 'stack-agent' },
          },
          () => {},
        ),
      /registered task conflict/,
    );
    const started = f.apply(f.start);
    assert.equal(started.child.status, 'active');
    assert.equal(f.git(f.path, 'rev-parse', 'HEAD'), f.rootHead);
    const head = f.commit(f.path, 'module/child.txt', 'child');
    const published = f.apply(f.publish(head), { cwd: f.path });
    assert.equal(published.child.status, 'pr-open');
    assert.equal(published.child.prNumber, 2);
    assert.equal(published.child.headSha, head);
    assert.equal(f.rows[1].isDraft, true);
    assert.equal(f.rows[1].baseRefName, 'feat/root');
    assert.equal(f.git(f.rootPath, 'rev-parse', 'HEAD'), f.rootHead);
    assert.equal(f.git(f.cwd, 'rev-parse', 'main'), f.base);
    assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
    assert.equal(f.apply(f.publish(head)).action, 'already-published');
    assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
  }),
);

linux('fails closed on stale reviewed revision, wrong identity and non-draft root', () =>
  fixture((f) => {
    const plan = f.run(f.reserve);
    assert.throws(() => f.run({ ...f.reserve, owner: 'other' }), /owned open root/);
    assert.throws(
      () => f.run({ ...f.reserve, apply: true, reviewed: true, revision: 'a'.repeat(40) }),
      /revision changed/,
    );
    f.rootPr.isDraft = false;
    assert.throws(
      () => f.run({ ...f.reserve, apply: true, reviewed: true, revision: plan.revision }),
      /open draft PR/,
    );
    f.rootPr.isDraft = true;
    f.rows.push({ ...f.rootPr, number: 3, headRefName: 'feat/other', baseRefName: 'feat/root' });
    assert.throws(() => f.run(f.reserve), /unreviewed open PR/);
    assert.equal(readRegistry({ cwd: f.cwd }).revision, f.published.revision);
  }),
);

linux('refuses other claims, path overlap and a second child', () =>
  fixture((f) => {
    assert.throws(
      () => f.run({ ...f.reserve, path: join(f.rootPath, 'nested') }),
      /registered conflict|overlaps/,
    );
    f.apply(f.reserve);
    assert.throws(
      () =>
        f.run({
          ...f.reserve,
          id: 'child-two',
          branch: 'feat/child-two',
          path: join(f.dir, 'two'),
        }),
      /only one child/,
    );
    const snap = readRegistry({ cwd: f.cwd });
    registerTask({
      cwd: f.cwd,
      expectedRevision: snap.revision,
      task: {
        id: 'external',
        owner: 'other-agent',
        title: 'Other',
        scopes: ['module/other.txt'],
        branch: 'feat/other',
        worktree: join(f.dir, 'other'),
        baseSha: f.base,
        issueNumber: null,
        dependencies: [],
      },
    });
    assert.throws(() => f.run(f.start), /registered conflict/);
    assert.equal(existsSync(f.path), false);
  }),
);

linux('recovers exact planned checkout after interrupted worktree creation', () =>
  fixture((f) => {
    f.apply(f.reserve);
    f.git(f.cwd, 'worktree', 'add', '-b', 'feat/child', f.path, f.rootHead);
    writeFileSync(join(f.path, 'keep.txt'), 'preserve');
    assert.throws(() => f.run(f.start), /dirty/);
    rmSync(join(f.path, 'keep.txt'));
    assert.equal(f.run(f.start).recover, true);
    assert.equal(f.apply(f.start).child.headSha, f.rootHead);
  }),
);

linux('rejects temporary out-of-scope child changes even if reverted', () =>
  fixture((f) => {
    f.apply(f.reserve);
    f.apply(f.start);
    f.commit(f.path, 'outside.txt', 'outside');
    f.git(f.path, 'rm', 'outside.txt');
    f.git(f.path, 'commit', '-m', 'revert');
    const head = f.commit(f.path, 'module/child.txt', 'valid');
    assert.throws(() => f.run(f.publish(head)), /outside registered scope/);
    assert.throws(() => f.git(f.origin, 'rev-parse', '--verify', 'refs/heads/feat/child'));
  }),
);

linux(
  'retains reservation after push and retries exact draft publication without repeated push',
  () =>
    fixture((f) => {
      f.apply(f.reserve);
      f.apply(f.start);
      const head = f.commit(f.path, 'module/child.txt', 'child');
      f.failCreate(true);
      assert.throws(() => f.apply(f.publish(head)), /simulated create failure/);
      const child = readRegistry({ cwd: f.cwd }).state.tasks.find((t) => t.id === 'child-task');
      assert.equal(child.status, 'active');
      assert.equal(child.prNumber, null);
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/feat/child'), head);
      assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
      f.failCreate(false);
      assert.equal(f.apply(f.publish(head)).child.prNumber, 2);
      assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
      const later = f.commit(f.path, 'module/child.txt', 'later');
      assert.throws(() => f.run(f.publish(later)), /unreviewed open PR|update is not supported/);
    }),
);

test('strict CLI requires exact hashes and reviewed apply', () => {
  const common = [
    '--parent',
    'root-task',
    '--owner',
    'stack-agent',
    '--id',
    'child-task',
    '--parent-head',
    'a'.repeat(40),
  ];
  assert.equal(parseChildArgs(['start', ...common]).action, 'start');
  assert.throws(() => parseChildArgs(['start', ...common, '--apply']), /reviewed/);
  assert.throws(
    () => parseChildArgs(['start', ...common, '--revision', 'a'.repeat(40)]),
    /reviewed/,
  );
  assert.throws(() => parseChildArgs(['start', ...common, '--force']), /unknown/);
  assert.throws(() => parseChildArgs(['publish', ...common]), /exact child head/);
});
