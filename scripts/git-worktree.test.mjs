import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { inspectWorktrees, parseWorktreeArgs, removeWorktree } from './git-worktree.mjs';

function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-worktree-'));
  const cwd = join(dir, 'repo');
  const path = join(dir, 'linked space');
  const git = (args, at = cwd) =>
    execFileSync('git', args, {
      cwd: at,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  try {
    git(['init', '-b', 'main', cwd], dir);
    git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'base',
    ]);
    git(['worktree', 'add', '--detach', path]);
    const sha = git(['rev-parse', 'HEAD'], path);
    callback({ dir, cwd, path, sha, git, exclusive: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('clean detached worktree is removed with recoverable exact HEAD and metadata', () =>
  fixture((f) => {
    f.git(
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'detached',
      ],
      f.path,
    );
    const sha = f.git(['rev-parse', 'HEAD'], f.path);
    const result = removeWorktree({ ...f, sha });
    assert.equal(existsSync(f.path), false);
    assert.equal(f.git(['rev-parse', result.prefix + '/' + sha]), sha);
    assert.equal(f.git(['rev-parse', result.prefix + '/' + f.sha]), f.sha);
    assert.equal(JSON.parse(readFileSync(join(result.archive, 'manifest.json'), 'utf8')).sha, sha);
    assert.ok(existsSync(join(result.archive, 'metadata', 'HEAD')));
  }));

test('missing worktree registration is individually removed with recovery data', () =>
  fixture((f) => {
    rmSync(f.path, { recursive: true });
    assert.equal(
      inspectWorktrees(f.cwd).find((entry) => entry.path === f.path).status,
      'missing-review',
    );
    const result = removeWorktree(f);
    assert.equal(inspectWorktrees(f.cwd).length, 1);
    assert.equal(f.git(['rev-parse', result.prefix + '/' + f.sha]), f.sha);
  }));

test('missing directory with staged index changes is retained', () =>
  fixture((f) => {
    writeFileSync(join(f.path, 'staged'), 'uncommitted');
    f.git(['add', 'staged'], f.path);
    rmSync(f.path, { recursive: true });
    assert.throws(() => removeWorktree(f));
    assert.equal(inspectWorktrees(f.cwd).length, 2);
  }));

test('existing untracked or ignored files prevent removal', () =>
  fixture((f) => {
    const file = join(f.path, 'local');
    writeFileSync(file, 'keep');
    assert.throws(() => removeWorktree(f), /contains/);
    writeFileSync(join(f.cwd, '.git', 'info', 'exclude'), 'local\n');
    assert.throws(() => removeWorktree(f), /contains/);
    assert.equal(readFileSync(file, 'utf8'), 'keep');
  }));

test('locked, primary, current, wrong SHA and unconfirmed worktrees are protected', () =>
  fixture((f) => {
    assert.throws(() => removeWorktree({ ...f, path: f.cwd }));
    assert.throws(() => removeWorktree({ ...f, cwd: f.path }));
    assert.throws(() => removeWorktree({ ...f, sha: 'a'.repeat(40) }));
    assert.throws(() => removeWorktree({ ...f, exclusive: false }));
    f.git(['worktree', 'lock', f.path]);
    assert.throws(() => removeWorktree(f));
    assert.ok(existsSync(f.path));
  }));

test('named branch remains after removing its clean worktree', () =>
  fixture((f) => {
    f.git(['switch', '-c', 'feat/example'], f.path);
    removeWorktree(f);
    assert.equal(f.git(['rev-parse', 'refs/heads/feat/example']), f.sha);
  }));

test('mutating CLI needs exact path, full SHA, explicit apply and exclusivity', () => {
  const path = resolveForTest();
  const sha = 'a'.repeat(40);
  const args = ['remove', '--apply', '--exclusive', '--path', path, '--sha', sha];
  assert.equal(parseWorktreeArgs([]).action, 'list');
  assert.deepEqual(parseWorktreeArgs(args), { action: 'remove', exclusive: true, path, sha });
  assert.throws(() => parseWorktreeArgs(args.filter((arg) => arg !== '--apply')));
  assert.throws(() => parseWorktreeArgs([...args, '--force']));
  assert.throws(() => parseWorktreeArgs([...args.slice(0, -1), 'abcd']));
});
function resolveForTest() {
  return join(tmpdir(), 'test-worktree');
}

test('a reappeared directory without its Git pointer is not treated as missing', () =>
  fixture((f) => {
    rmSync(join(f.path, '.git'));
    writeFileSync(join(f.path, 'keep'), 'local data');
    assert.throws(() => removeWorktree(f));
    assert.equal(readFileSync(join(f.path, 'keep'), 'utf8'), 'local data');
  }));
