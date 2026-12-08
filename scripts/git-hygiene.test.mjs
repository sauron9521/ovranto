import assert from 'node:assert/strict';
import { test } from 'vitest';
import { classifyBranch, githubRepository, parseArgs, parseWorktrees } from './git-hygiene.mjs';

const sha = 'a'.repeat(40);
const merge = 'b'.repeat(40);
const branch = { name: 'feat/example', sha };
const repository = 'owner/ovranto';
const pr = {
  number: 42,
  state: 'MERGED',
  baseRefName: 'main',
  headRefName: branch.name,
  headRefOid: sha,
  headRepository: { nameWithOwner: repository },
  mergeCommit: { oid: merge },
};
const evidence = (overrides = {}) => ({
  worktrees: [],
  remote: new Map(),
  open: [],
  merged: [pr],
  ancestors: new Set([merge]),
  liveVerified: true,
  repository,
  ...overrides,
});

test('parses NUL worktree records with spaces and stale or locked flags', () => {
  const result = parseWorktrees(
    'worktree /tmp/a b\0HEAD ' +
      sha +
      '\0branch refs/heads/feat/example\0prunable missing path\0\0worktree /tmp/c\0HEAD ' +
      merge +
      '\0detached\0locked\0\0',
  );
  assert.deepEqual(result, [
    { path: '/tmp/a b', branch: branch.name, head: sha, prunable: true, locked: false },
    { path: '/tmp/c', branch: null, head: merge, prunable: false, locked: true },
  ]);
});

test('main, registered worktrees, open PRs and live branches stay protected', () => {
  assert.equal(classifyBranch({ name: 'main', sha }, evidence()).status, 'protected-main');
  assert.equal(
    classifyBranch(branch, evidence({ worktrees: [{ branch: branch.name, prunable: true }] }))
      .status,
    'registered-worktree',
  );
  assert.equal(
    classifyBranch(branch, evidence({ open: [{ headRefName: branch.name }] })).status,
    'open-pr',
  );
  assert.equal(
    classifyBranch(branch, evidence({ remote: new Map([[branch.name, sha]]) })).status,
    'remote-branch',
  );
});

test('local-only or stale evidence cannot nominate a candidate', () => {
  assert.equal(
    classifyBranch(branch, evidence({ liveVerified: false, ancestors: new Set([sha, merge]) }))
      .status,
    'live-evidence-required',
  );
});

test('exact same-repository squash PR with reachable merge commit is a candidate', () => {
  assert.deepEqual(classifyBranch(branch, evidence()), { status: 'candidate-merged-pr', pr: 42 });
  assert.equal(
    classifyBranch(branch, evidence({ ancestors: new Set([sha]) })).status,
    'candidate-ancestor',
  );
});

test('mismatched head, fork, target, unmerged or unreachable PR is not evidence', () => {
  for (const override of [
    { headRefOid: merge },
    { headRepository: { nameWithOwner: 'other/ovranto' } },
    { baseRefName: 'develop' },
    { state: 'CLOSED' },
    { mergeCommit: { oid: sha } },
    { headRefName: 'other' },
    { headRepository: null },
  ]) {
    assert.equal(
      classifyBranch(branch, evidence({ merged: [{ ...pr, ...override }] })).status,
      'manual-review',
    );
  }
});

test('accepts supported origin formats and refuses arbitrary hosts or credentials', () => {
  for (const url of [
    'https://github.com/owner/ovranto.git',
    'git@github.com:owner/ovranto.git',
    'ssh://git@github.com/owner/ovranto',
  ]) {
    assert.equal(githubRepository(url), repository);
  }
  assert.throws(() => githubRepository('https://token@github.com/owner/ovranto'));
  assert.throws(() => githubRepository('https://example.com/owner/ovranto'));
});

test('command line rejects mutation and unknown flags', () => {
  assert.deepEqual(parseArgs(['cleanup', '--github', '--json']), {
    command: 'cleanup',
    github: true,
    json: true,
  });
  assert.throws(() => parseArgs(['cleanup', '--apply']));
  assert.throws(() => parseArgs(['delete']));
});
