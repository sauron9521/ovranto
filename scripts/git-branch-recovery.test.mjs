import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { archiveBranch, parseMutationArgs, restoreBranch } from './git-branch-recovery.mjs';

function fixture(callback) {
  const cwd = mkdtempSync(join(tmpdir(), 'ovranto-git-recovery-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '-b', 'main');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'base',
    );
    const sha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', sha);
    git('branch', 'feat/example');
    const name = 'feat/example';
    const backup = 'refs/ovranto/cleanup/' + sha + '/' + name;
    const inspect = () => ({
      liveVerified: true,
      trackingMain: sha,
      branches: [{ name, sha, status: 'candidate-merged-pr' }],
    });
    callback({ cwd, git, sha, name, backup, inspect });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('atomic archive and restore keep the exact commit and refuse overwrite', () =>
  fixture((f) => {
    archiveBranch(f);
    assert.throws(() => f.git('show-ref', '--verify', 'refs/heads/' + f.name));
    assert.equal(f.git('rev-parse', f.backup), f.sha);
    restoreBranch(f);
    assert.equal(f.git('rev-parse', 'refs/heads/' + f.name), f.sha);
    assert.throws(() => restoreBranch(f));
    archiveBranch(f);
    assert.equal(f.git('rev-parse', f.backup), f.sha);
  }));

test('wrong evidence and protected main cannot archive', () =>
  fixture((f) => {
    for (const status of ['open-pr', 'remote-branch', 'registered-worktree', 'manual-review']) {
      assert.throws(() =>
        archiveBranch({
          ...f,
          inspect: () => ({
            liveVerified: true,
            trackingMain: f.sha,
            branches: [{ name: f.name, sha: f.sha, status }],
          }),
        }),
      );
    }
    assert.throws(() =>
      archiveBranch({ ...f, inspect: () => ({ liveVerified: false, branches: [] }) }),
    );
    assert.throws(() => archiveBranch({ ...f, name: 'main' }));
    assert.equal(f.git('rev-parse', 'refs/heads/' + f.name), f.sha);
    assert.throws(() => f.git('show-ref', '--verify', f.backup));
  }));

test('a changed tip or main fails atomically without creating a backup', () =>
  fixture((f) => {
    f.git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'new',
    );
    const next = f.git('rev-parse', 'HEAD');
    f.git('update-ref', 'refs/heads/' + f.name, next);
    assert.throws(() => archiveBranch(f));
    assert.equal(f.git('rev-parse', 'refs/heads/' + f.name), next);
    assert.throws(() => f.git('show-ref', '--verify', f.backup));
    f.git('update-ref', 'refs/heads/' + f.name, f.sha);
    f.git('update-ref', 'refs/remotes/origin/main', next);
    assert.throws(() => archiveBranch(f));
    assert.equal(f.git('rev-parse', 'refs/heads/' + f.name), f.sha);
    assert.throws(() => f.git('show-ref', '--verify', f.backup));
  }));

test('fresh worktree protection overrides a stale candidate report', () =>
  fixture((f) => {
    f.git('worktree', 'add', join(f.cwd, 'linked'), f.name);
    assert.throws(() => archiveBranch(f), /registered in a worktree/);
    assert.equal(f.git('rev-parse', 'refs/heads/' + f.name), f.sha);
    assert.throws(() => f.git('show-ref', '--verify', f.backup));
  }));

test('wrong backup fails restore without creating a branch', () =>
  fixture((f) => {
    f.git('branch', '-d', f.name);
    assert.throws(() => restoreBranch(f));
    assert.throws(() => f.git('show-ref', '--verify', 'refs/heads/' + f.name));
  }));

test('mutations require explicit exclusive access, exact SHA and one branch', () => {
  const sha = 'a'.repeat(40);
  const args = [
    'cleanup',
    '--apply',
    '--github',
    '--exclusive',
    '--branch',
    'feat/example',
    '--sha',
    sha,
  ];
  assert.deepEqual(parseMutationArgs(args), { command: 'cleanup', name: 'feat/example', sha });
  for (const flag of ['--apply', '--github', '--exclusive']) {
    assert.throws(() => parseMutationArgs(args.filter((arg) => arg !== flag)));
  }
  assert.throws(() => parseMutationArgs([...args, '--branch', 'other']));
  assert.throws(() => parseMutationArgs([...args.slice(0, -1), 'abc']));
  assert.throws(() =>
    parseMutationArgs([
      'restore',
      '--exclusive',
      '--branch',
      'feat/example',
      '--sha',
      sha,
      '--apply',
    ]),
  );
});

test('conflicting recovery ref fails without deleting the branch', () =>
  fixture((f) => {
    f.git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'other',
    );
    const other = f.git('rev-parse', 'HEAD');
    f.git('update-ref', f.backup, other);
    assert.throws(() => archiveBranch(f));
    assert.equal(f.git('rev-parse', 'refs/heads/' + f.name), f.sha);
    assert.equal(f.git('rev-parse', f.backup), other);
  }));

test('symbolic branch aliases cannot archive the underlying ref', () =>
  fixture((f) => {
    f.git('symbolic-ref', 'refs/heads/' + f.name, 'refs/heads/main');
    assert.throws(() => archiveBranch(f), /Symbolic refs/);
    assert.equal(f.git('symbolic-ref', 'refs/heads/' + f.name), 'refs/heads/main');
    assert.equal(f.git('rev-parse', 'refs/heads/main'), f.sha);
  }));
