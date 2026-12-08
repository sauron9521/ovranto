import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { collectHealth, parseHealthArgs, reportExitCode } from './git-health.mjs';

const sha = 'a'.repeat(40);
const primary = { path: '/repo', branch: 'main', head: sha, prunable: false, locked: false };
const local = () => ({
  trackingMain: sha,
  ahead: 0,
  behind: 0,
  trackingRefs: 1,
  branches: [{ name: 'main', sha, status: 'protected-main' }],
  worktrees: [primary],
  liveVerified: false,
});
const primarySync = () => ({
  branch: 'refs/heads/main',
  local: sha,
  tracking: sha,
  ahead: 0,
  behind: 0,
  dirty: false,
  hidden: 0,
  inProgress: null,
  blockers: [],
});
const plan = () => ({
  main: sha,
  policy: { blockers: [] },
  mainRuns: [{ status: 'green' }, { status: 'green' }],
  pullRequests: [],
  queue: [],
});
const options = (overrides = {}) => ({
  cwd: '/other-worktree',
  repository: ({ github }) => ({
    ...local(),
    liveVerified: github,
    remoteBranches: 1,
    counts: {},
    warnings: [],
  }),
  worktree: () => [{ ...primary, status: 'primary' }],
  sync: (cwd) => {
    assert.equal(cwd, primary.path);
    return primarySync();
  },
  merge: () => plan(),
  ...overrides,
});

test('local report checks primary rather than current worktree and never queries GitHub', () => {
  const report = collectHealth(
    options({
      repository: ({ github }) => {
        assert.equal(github, false);
        return local();
      },
      merge: () => {
        throw new Error('unexpected network');
      },
    }),
  );
  assert.equal(report.scope, 'local-only');
  assert.equal(report.status, 'clear');
  assert.equal(report.live.status, 'not-requested');
  assert.equal(reportExitCode(report, true), 0);
});

test('advisory targets, prunable worktrees and dirty main produce review, not deletion', () => {
  const many = Array.from({ length: 16 }, (_, index) => ({ name: 'feat/' + index, sha }));
  const missing = Array.from({ length: 6 }, (_, index) => ({
    ...primary,
    path: '/missing/' + index,
    branch: null,
    prunable: true,
  }));
  const report = collectHealth(
    options({
      repository: () => ({
        ...local(),
        branches: [...local().branches, ...many],
        behind: 10,
        worktrees: [primary, ...missing],
      }),
      worktree: () => [
        { ...primary, status: 'primary' },
        ...missing.map((tree) => ({ ...tree, status: 'missing-review' })),
      ],
      sync: () => ({ ...primarySync(), behind: 10, dirty: true, blockers: ['dirty-checkout'] }),
    }),
  );
  assert.equal(report.status, 'review');
  assert.equal(report.local.missing, 6);
  assert.deepEqual(
    report.issues.map((issue) => issue.code),
    [
      'branch-target-exceeded',
      'worktree-target-exceeded',
      'prunable-worktrees',
      'main-behind',
      'main-sync-blocked',
    ],
  );
  assert.equal(reportExitCode(report), 0);
  assert.equal(reportExitCode(report, true), 2);
});

test('verified GitHub report preserves explicit cleanup and merge review evidence', () => {
  const candidate = { name: 'feat/old', sha, status: 'candidate-ancestor' };
  const report = collectHealth(
    options({
      github: true,
      repository: ({ github }) => ({
        ...local(),
        branches: [
          ...local().branches,
          { ...candidate, status: github ? candidate.status : 'live-evidence-required' },
        ],
        liveVerified: github,
        remoteBranches: 1,
        counts: {},
        warnings: [],
      }),
      merge: () => ({
        ...plan(),
        mainRuns: [{ status: 'pending' }],
        pullRequests: [{ status: 'blocked' }],
      }),
    }),
  );
  assert.equal(report.live.status, 'verified');
  assert.deepEqual(report.live.cleanup.candidates, [candidate]);
  assert.equal(report.status, 'review');
  assert.deepEqual(
    report.issues.map((issue) => issue.code),
    ['branch-cleanup-review', 'main-ci-not-green', 'pr-review-blockers'],
  );
});

test('failed or stale remote evidence leaves local diagnostics and never reports clear', () => {
  for (const repository of [
    ({ github }) => {
      if (github) throw new Error('network');
      return local();
    },
    () => local(),
  ]) {
    const report = collectHealth(options({ github: true, repository }));
    assert.equal(report.status, 'incomplete');
    assert.equal(report.live.cleanup, null);
    assert.equal(report.local.branches, 1);
    assert.equal(reportExitCode(report), 1);
  }
  const report = collectHealth(
    options({
      github: true,
      merge: () => {
        throw new Error('network');
      },
    }),
  );
  assert.equal(report.status, 'incomplete');
  assert.equal(report.live.cleanup, null);
});

test('changed main or local inventory suppresses stale remote cleanup evidence', () => {
  const changed = collectHealth(
    options({ github: true, merge: () => ({ ...plan(), main: 'b'.repeat(40) }) }),
  );
  assert.equal(changed.status, 'incomplete');
  assert.equal(changed.live.cleanup, null);
  let calls = 0;
  const report = collectHealth(
    options({
      github: true,
      repository: ({ github }) => {
        calls += 1;
        return {
          ...local(),
          liveVerified: github,
          branches:
            calls === 3 ? [...local().branches, { name: 'feat/new', sha }] : local().branches,
        };
      },
    }),
  );
  assert.equal(report.status, 'incomplete');
  assert.equal(report.live.cleanup, null);
  assert.equal(report.live.merge, null);
  assert.ok(report.issues.some((issue) => issue.code === 'local-snapshot-changed'));
});

test('local snapshot inconsistency and failed recheck are explicit incomplete results', () => {
  const report = collectHealth(options({ sync: () => ({ ...primarySync(), behind: 1 }) }));
  assert.equal(report.status, 'incomplete');
  let calls = 0;
  const unavailable = collectHealth(
    options({
      repository: () => {
        if (++calls > 1) throw new Error('changed');
        return local();
      },
    }),
  );
  assert.equal(unavailable.status, 'incomplete');
});

test('real local report does not modify refs, working files or worktree registry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-health-'));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  try {
    git('init', '-b', 'main');
    git('commit', '--allow-empty', '-m', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('branch', 'feat/keep');
    writeFileSync(join(dir, 'local.txt'), 'keep');
    const before = [
      git('show-ref'),
      git('worktree', 'list', '--porcelain'),
      git('status', '--porcelain'),
    ];
    const report = collectHealth({ cwd: dir });
    assert.equal(report.status, 'review');
    assert.equal(report.local.main.dirty, true);
    assert.deepEqual(
      [git('show-ref'), git('worktree', 'list', '--porcelain'), git('status', '--porcelain')],
      before,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI accepts only diagnostic flags and distinguishes review from incomplete', () => {
  assert.deepEqual(parseHealthArgs(['--github', '--check']), { github: true, check: true });
  assert.throws(() => parseHealthArgs(['--apply']));
  assert.throws(() => parseHealthArgs(['--github', '--github']));
  assert.equal(reportExitCode({ status: 'incomplete' }, true), 1);
});

test('registry revision changes invalidate otherwise identical live inventory', () => {
  let calls = 0;
  const report = collectHealth(
    options({
      github: true,
      repository: ({ github }) => ({
        ...local(),
        liveVerified: github,
        registryRevision: ++calls === 3 ? 'b'.repeat(40) : 'c'.repeat(40),
        remoteBranches: 1,
        counts: {},
        warnings: [],
      }),
    }),
  );
  assert.equal(report.status, 'incomplete');
  assert.equal(report.live.cleanup, null);
  assert.equal(report.live.merge, null);
});
