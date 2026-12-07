import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { inspectStack, parseStackArgs, promoteStack } from './git-stack.mjs';

const repo = 'owner/ovranto';
function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-stack-'));
  const origin = join(dir, 'origin');
  const cwd = join(dir, 'local');
  const path = join(dir, 'promoted space');
  const git = (at, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  const commit = (file, value, message) => {
    writeFileSync(join(cwd, file), value);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-m', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  try {
    git(dir, 'init', '--bare', '-b', 'main', origin);
    git(dir, 'clone', origin, cwd);
    git(cwd, 'config', 'user.name', 'Test');
    git(cwd, 'config', 'user.email', 'test@example.invalid');
    const base = commit('base.txt', 'base', 'base');
    git(cwd, 'push', '-u', 'origin', 'main');
    git(cwd, 'switch', '-c', 'feat/parent');
    const parentHead = commit('parent.txt', 'parent', 'parent change');
    git(cwd, 'push', 'origin', 'feat/parent');
    git(cwd, 'switch', '-c', 'feat/child');
    const first = commit('child.txt', 'first', 'child one');
    const childHead = commit('child.txt', 'second', 'child two');
    git(cwd, 'push', 'origin', 'feat/child');
    git(cwd, 'switch', 'main');
    const parentPr = {
      number: 1,
      state: 'OPEN',
      headRefName: 'feat/parent',
      headRefOid: parentHead,
      baseRefName: 'main',
      headRepository: { nameWithOwner: repo },
    };
    const childPr = {
      number: 2,
      state: 'OPEN',
      headRefName: 'feat/child',
      headRefOid: childHead,
      baseRefName: 'feat/parent',
      headRepository: { nameWithOwner: repo },
    };
    const github = (_cwd, args) => JSON.stringify(args[2] === '1' ? parentPr : childPr);
    const mergeParent = () => {
      git(cwd, 'merge', '--squash', 'feat/parent');
      git(cwd, 'commit', '-m', 'squash parent');
      parentPr.mergeCommit = { oid: git(cwd, 'rev-parse', 'HEAD') };
      parentPr.state = 'MERGED';
      git(cwd, 'push', 'origin', 'main');
      git(cwd, 'push', 'origin', '--delete', 'feat/parent');
      childPr.baseRefName = 'main';
    };
    callback({
      cwd,
      dir,
      origin,
      path,
      git,
      commit,
      base,
      first,
      parentHead,
      childHead,
      parentPr,
      childPr,
      mergeParent,
      options: {
        cwd,
        path,
        name: 'feat/promoted',
        parent: 1,
        child: 2,
        github,
        getRepository: () => repo,
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('open parent produces child-only plan without modifying refs or files', () =>
  fixture((f) => {
    const plan = inspectStack(f.options);
    assert.equal(plan.status, 'waiting-for-parent');
    assert.deepEqual(plan.commits, [f.first, f.childHead]);
    assert.throws(() => promoteStack(f.options), /Parent must be merged/);
    assert.equal(existsSync(f.path), false);
    assert.equal(f.git(f.cwd, 'rev-parse', 'HEAD'), f.base);
  }));

test('squash parent promotion replays only child commits and preserves original branch and main', () =>
  fixture((f) => {
    f.mergeParent();
    const plan = promoteStack(f.options);
    assert.equal(plan.action, 'promotion-plan');
    assert.equal(existsSync(f.path), false);
    const result = promoteStack({
      ...f.options,
      apply: true,
      exclusive: true,
      expectedParent: plan.parentHead,
      expectedChild: plan.childHead,
      expectedBase: plan.base,
    });
    assert.equal(result.action, 'promoted-locally');
    assert.equal(f.git(f.path, 'rev-list', '--count', plan.base + '..HEAD'), '2');
    assert.equal(f.git(f.path, 'log', '--format=%s', plan.base + '..HEAD'), 'child two\nchild one');
    assert.equal(readFileSync(join(f.path, 'parent.txt'), 'utf8'), 'parent');
    assert.equal(readFileSync(join(f.path, 'child.txt'), 'utf8'), 'second');
    assert.equal(f.git(f.cwd, 'rev-parse', 'feat/child'), f.childHead);
    assert.equal(f.git(f.origin, 'rev-parse', 'feat/child'), f.childHead);
    assert.equal(f.git(f.cwd, 'rev-parse', 'main'), plan.base);
    assert.throws(() => f.git(f.origin, 'rev-parse', '--verify', 'feat/promoted'));
  }));

test('apply refuses absent exclusivity, stale reviewed SHAs or occupied worktree', () =>
  fixture((f) => {
    f.mergeParent();
    const plan = promoteStack(f.options);
    const apply = {
      ...f.options,
      apply: true,
      expectedParent: plan.parentHead,
      expectedChild: plan.childHead,
      expectedBase: plan.base,
    };
    assert.throws(() => promoteStack(apply), /exclusive/);
    assert.throws(
      () => promoteStack({ ...apply, exclusive: true, expectedChild: f.base }),
      /exact reviewed/,
    );
    assert.equal(existsSync(f.path), false);
    writeFileSync(f.path, 'keep');
    assert.throws(() => promoteStack(f.options), /Destination/);
    assert.equal(readFileSync(f.path, 'utf8'), 'keep');
  }));

test('reject unrelated, fork, closed and mismatched remote PR evidence', () =>
  fixture((f) => {
    const original = { ...f.childPr };
    for (const change of [
      { baseRefName: 'main' },
      { state: 'CLOSED' },
      { headRepository: { nameWithOwner: 'fork/ovranto' } },
      { headRefOid: f.first },
    ]) {
      Object.assign(f.childPr, original, change);
      assert.throws(() => inspectStack(f.options));
    }
    Object.assign(f.childPr, original);
    f.git(f.cwd, 'switch', 'feat/parent');
    f.parentPr.headRefOid = f.commit('other.txt', 'other', 'changed parent');
    f.git(f.cwd, 'push', 'origin', 'feat/parent');
    assert.throws(() => inspectStack(f.options), /descend/);
  }));

test('nonlinear child history requires manual review', () =>
  fixture((f) => {
    f.git(f.cwd, 'switch', 'feat/child');
    f.git(f.cwd, 'switch', '-c', 'feat/side', f.parentHead);
    f.commit('side.txt', 'side', 'side');
    f.git(f.cwd, 'switch', 'feat/child');
    f.git(f.cwd, 'merge', '--no-ff', 'feat/side', '-m', 'merge side');
    f.childPr.headRefOid = f.git(f.cwd, 'rev-parse', 'HEAD');
    f.git(f.cwd, 'push', 'origin', 'feat/child');
    assert.throws(() => inspectStack(f.options), /Nonlinear/);
  }));

test('conflicting replay preserves original and leaves new checkout for review', () =>
  fixture((f) => {
    f.mergeParent();
    f.commit('child.txt', 'conflicting main content', 'main change');
    f.git(f.cwd, 'push', 'origin', 'main');
    const plan = promoteStack(f.options);
    assert.throws(
      () =>
        promoteStack({
          ...f.options,
          apply: true,
          exclusive: true,
          expectedParent: plan.parentHead,
          expectedChild: plan.childHead,
          expectedBase: plan.base,
        }),
      /Replay failed/,
    );
    assert.equal(existsSync(f.path), true);
    assert.equal(f.git(f.path, 'rev-parse', 'CHERRY_PICK_HEAD'), f.first);
    assert.equal(f.git(f.cwd, 'rev-parse', 'feat/child'), f.childHead);
  }));

test('CLI refuses unknown mutation flags and requires distinct positive PR numbers at inspection', () => {
  assert.deepEqual(parseStackArgs(['inspect', '--parent', '1', '--child', '2']), {
    action: 'inspect',
    parent: '1',
    child: '2',
  });
  assert.throws(() => parseStackArgs(['inspect', '--parent', '0', '--child', '2']));
  assert.throws(() => parseStackArgs(['inspect', '--parent', '1', '--child', '2', '--apply']));
  assert.throws(() => inspectStack({ parent: 1, child: 1 }), /differ/);
});
