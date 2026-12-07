import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { inspectSync, parseSyncArgs, syncMain, verifyBase } from './git-sync.mjs';

function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-git-sync-'));
  const origin = join(dir, 'origin');
  const cwd = join(dir, 'local');
  const git = (at, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  try {
    git(dir, 'init', '-b', 'main', origin);
    writeFileSync(join(origin, 'tracked'), 'base\n');
    writeFileSync(join(origin, '.gitignore'), 'ignored\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-m', 'base');
    git(dir, 'clone', origin, cwd);
    const base = git(cwd, 'rev-parse', 'HEAD');
    writeFileSync(join(origin, 'tracked'), 'remote\n');
    git(origin, 'commit', '-am', 'next');
    const next = git(origin, 'rev-parse', 'HEAD');
    callback({ cwd, origin, git, base, next, exclusive: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('read-only inspection and stale base check do not fetch; apply fast-forwards clean main', () =>
  fixture((f) => {
    assert.equal(inspectSync(f.cwd).tracking, f.base);
    assert.throws(() => verifyBase(f.cwd), /stale/);
    assert.equal(f.git(f.cwd, 'rev-parse', 'origin/main'), f.base);
    const result = syncMain(f);
    assert.equal(result.action, 'fast-forwarded');
    assert.equal(result.after.local, f.next);
    assert.equal(readFileSync(join(f.cwd, 'tracked'), 'utf8'), 'remote\n');
    assert.equal(syncMain(f).action, 'already-current');
    assert.equal(verifyBase(f.cwd).verified, true);
  }));

test('tracked, staged and untracked changes block synchronization before fetch', () =>
  fixture((f) => {
    writeFileSync(join(f.cwd, 'tracked'), 'local');
    assert.throws(() => syncMain(f), /dirty-checkout/);
    f.git(f.cwd, 'add', 'tracked');
    assert.throws(() => syncMain(f), /dirty-checkout/);
    f.git(f.cwd, 'restore', '--staged', '--worktree', 'tracked');
    writeFileSync(join(f.cwd, 'untracked'), 'keep');
    assert.throws(() => syncMain(f), /dirty-checkout/);
    assert.equal(f.git(f.cwd, 'rev-parse', 'origin/main'), f.base);
    assert.equal(readFileSync(join(f.cwd, 'untracked'), 'utf8'), 'keep');
  }));

test('divergence or local unique commits never trigger reset or rebase', () =>
  fixture((f) => {
    f.git(f.cwd, 'commit', '--allow-empty', '-m', 'local');
    const local = f.git(f.cwd, 'rev-parse', 'HEAD');
    assert.throws(() => syncMain(f), /unique-commits/);
    assert.equal(f.git(f.cwd, 'rev-parse', 'HEAD'), local);
  }));

test('detached and feature checkouts cannot sync main', () =>
  fixture((f) => {
    f.git(f.cwd, 'switch', '-c', 'feat/example');
    assert.throws(() => syncMain(f), /not-main-checkout/);
    f.git(f.cwd, 'switch', '--detach');
    assert.throws(() => syncMain(f), /not-main-checkout/);
  }));

test('assume-unchanged and skip-worktree entries fail closed', () =>
  fixture((f) => {
    for (const flag of ['assume-unchanged', 'skip-worktree']) {
      f.git(f.cwd, 'update-index', '--' + flag, 'tracked');
      assert.throws(() => syncMain(f), /hidden-index-entries/);
      f.git(f.cwd, 'update-index', '--no-' + flag, 'tracked');
    }
  }));

test('ignored file collision is preserved rather than overwritten by fast-forward', () =>
  fixture((f) => {
    writeFileSync(join(f.origin, 'ignored'), 'remote');
    f.git(f.origin, 'add', '-f', 'ignored');
    f.git(f.origin, 'commit', '-m', 'track previously ignored file');
    writeFileSync(join(f.cwd, 'ignored'), 'local data');
    assert.throws(() => syncMain(f));
    assert.equal(readFileSync(join(f.cwd, 'ignored'), 'utf8'), 'local data');
    assert.equal(f.git(f.cwd, 'rev-parse', 'HEAD'), f.base);
  }));

test('fetch does not silently accept a rewritten remote main', () =>
  fixture((f) => {
    syncMain(f);
    f.git(f.origin, 'reset', '--hard', f.base);
    f.git(f.origin, 'commit', '--allow-empty', '-m', 'rewritten remote');
    assert.throws(() => syncMain(f));
    assert.equal(f.git(f.cwd, 'rev-parse', 'HEAD'), f.next);
    assert.equal(f.git(f.cwd, 'rev-parse', 'origin/main'), f.next);
  }));

test('apply is explicit and no force/stash/reset flags are accepted', () => {
  assert.equal(parseSyncArgs([]).action, 'inspect');
  assert.equal(parseSyncArgs(['--check-base']).action, 'check-base');
  assert.deepEqual(parseSyncArgs(['--exclusive', '--apply']), { action: 'apply', exclusive: true });
  for (const args of [['--apply'], ['--force'], ['--apply', '--exclusive', '--stash']])
    assert.throws(() => parseSyncArgs(args));
  assert.throws(() => syncMain(), /exclusive/);
});
