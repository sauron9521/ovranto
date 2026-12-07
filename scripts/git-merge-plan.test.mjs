import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  assessPr,
  inspectRules,
  mainRunStatus,
  inspectMergePlan,
  parseMergeArgs,
} from './git-merge-plan.mjs';

const repo = 'owner/ovranto';
const sha = 'a'.repeat(40);
const head = 'b'.repeat(40);
const ci = { name: 'CI', id: 416593012 };
const web = { name: 'Web / Integration E2E', id: 418574699 };
const names = ['Quality / Node 24', 'API e2e / PostgreSQL 17', 'Web / Real API and PostgreSQL'];
const settings = {
  allow_squash_merge: true,
  allow_merge_commit: false,
  allow_rebase_merge: false,
  allow_auto_merge: false,
};
const rules = [
  ...['deletion', 'non_fast_forward', 'pull_request'].map((type) => ({ type })),
  {
    type: 'required_status_checks',
    parameters: {
      strict_required_status_checks_policy: true,
      do_not_enforce_on_create: false,
      required_status_checks: names.map((context) => ({ context, integration_id: 15368 })),
    },
  },
];
const mainRun = (workflow, overrides = {}) => ({
  id: 1,
  workflow_id: workflow.id,
  repository: { full_name: repo },
  head_sha: sha,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  ...overrides,
});
const payload = (...rows) => ({ total_count: rows.length, workflow_runs: rows });
const check = (name, workflow, id) => ({
  name,
  workflowName: workflow.name,
  status: 'COMPLETED',
  conclusion: 'SUCCESS',
  detailsUrl: 'https://github.com/' + repo + '/actions/runs/' + id + '/job/42',
});
const pr = () => ({
  number: 42,
  state: 'OPEN',
  isDraft: false,
  isCrossRepository: false,
  baseRefName: 'main',
  baseRefOid: sha,
  headRefOid: head,
  headRefName: 'feat/example',
  headRepository: { nameWithOwner: repo },
  mergeStateStatus: 'CLEAN',
  mergeable: 'MERGEABLE',
  reviewDecision: '',
  statusCheckRollup: [check(names[0], ci, 2), check(names[1], ci, 2), check(names[2], web, 3)],
});
const getRun = (id) => ({
  ...mainRun(id === 2 ? ci : web),
  id,
  event: 'pull_request',
  head_sha: head,
  head_branch: 'feat/example',
});
const options = (overrides = {}) => ({
  pr: pr(),
  repo,
  sha,
  policy: inspectRules(rules, settings),
  mainRuns: [
    mainRunStatus(payload(mainRun(ci)), ci, repo, sha),
    mainRunStatus(payload(mainRun(web)), web, repo, sha),
  ],
  getRun,
  ...overrides,
});

test('live policy must retain strict required contexts and squash-only settings', () => {
  assert.deepEqual(inspectRules(rules, settings).blockers, []);
  assert.ok(inspectRules(rules.slice(1), settings).blockers.includes('missing-rule:deletion'));
  assert.ok(
    inspectRules(rules, { ...settings, allow_auto_merge: true }).blockers.includes(
      'merge-settings-changed',
    ),
  );
  const changed = structuredClone(rules);
  changed[3].parameters.required_status_checks[0].integration_id = 1;
  assert.ok(inspectRules(changed, settings).blockers.includes('required-check-contract-changed'));
  changed[3].parameters.strict_required_status_checks_policy = false;
  assert.ok(inspectRules(changed, settings).blockers.includes('strict-check-policy-changed'));
});

test('main push evidence uses latest exact commit and fails closed for missing or unrelated data', () => {
  assert.equal(mainRunStatus(payload(), ci, repo, sha).status, 'missing');
  assert.equal(
    mainRunStatus(
      payload(mainRun(ci), mainRun(ci, { id: 2, status: 'in_progress' })),
      ci,
      repo,
      sha,
    ).status,
    'pending',
  );
  assert.equal(
    mainRunStatus(
      payload(mainRun(ci), mainRun(ci, { id: 2, conclusion: 'failure' })),
      ci,
      repo,
      sha,
    ).status,
    'failed',
  );
  for (const change of [
    { event: 'workflow_dispatch' },
    { head_sha: head },
    { workflow_id: web.id },
    { head_branch: 'other' },
  ]) {
    assert.throws(() => mainRunStatus(payload(mainRun(ci, change)), ci, repo, sha));
  }
  assert.throws(() =>
    mainRunStatus({ total_count: 2, workflow_runs: [mainRun(ci)] }, ci, repo, sha),
  );
});

test('only clean PR with exact successful runs and green main is ready for owner review', () => {
  assert.equal(assessPr(options()).status, 'ready-for-owner-review');
  for (const change of [
    { isDraft: true },
    { state: 'MERGED' },
    { baseRefName: 'feat/parent' },
    { baseRefOid: head },
    { mergeStateStatus: 'BEHIND' },
    { mergeStateStatus: 'UNKNOWN' },
    { mergeable: 'CONFLICTING' },
    { isCrossRepository: true },
    { reviewDecision: 'CHANGES_REQUESTED' },
  ]) {
    assert.equal(assessPr(options({ pr: { ...pr(), ...change } })).status, 'blocked');
  }
  assert.ok(
    assessPr(options({ mainRuns: [{ status: 'pending' }] })).blockers.includes(
      'current-main-not-green',
    ),
  );
});

test('required checks cannot be missing, skipped, duplicated or attached to another run', () => {
  for (const statusCheckRollup of [
    [],
    [...pr().statusCheckRollup, pr().statusCheckRollup[0]],
    pr().statusCheckRollup.map((row) => ({ ...row, conclusion: 'SKIPPED' })),
    pr().statusCheckRollup.map((row) => ({ ...row, workflowName: 'Other' })),
  ]) {
    assert.equal(assessPr(options({ pr: { ...pr(), statusCheckRollup } })).status, 'blocked');
  }
  assert.equal(
    assessPr(options({ getRun: (id) => ({ ...getRun(id), head_sha: sha }) })).status,
    'blocked',
  );
  assert.equal(
    assessPr(options({ getRun: (id) => ({ ...getRun(id), status: 'in_progress' }) })).status,
    'blocked',
  );
});

test('other pending and failing jobs are blockers; expected skipped jobs are allowed', () => {
  const p = pr();
  p.statusCheckRollup.push({ name: 'optional', status: 'COMPLETED', conclusion: 'SKIPPED' });
  assert.equal(assessPr(options({ pr: p })).status, 'ready-for-owner-review');
  p.statusCheckRollup.push({ name: 'browser', status: 'IN_PROGRESS' });
  p.statusCheckRollup.push({ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' });
  const result = assessPr(options({ pr: p }));
  assert.deepEqual(result.pendingChecks, ['browser']);
  assert.equal(result.failedChecks[0].name, 'test');
  assert.equal(result.status, 'blocked');
});

test('queue is a read-only ordered snapshot and refuses a main advance', () => {
  const github = (_cwd, args) => {
    if (args[0] === 'pr')
      return args[1] === 'list'
        ? [pr(), { ...pr(), number: 12 }]
        : { ...pr(), number: Number(args[2]) };
    const path = args[1];
    if (path.endsWith('/rules/branches/main')) return rules;
    if (path === 'repos/' + repo) return settings;
    if (path.includes('/workflows/')) return payload(mainRun(path.includes('/ci.yml/') ? ci : web));
    return getRun(Number(path.split('/').at(-1)));
  };
  const input = { github, getRepository: () => repo, getMain: () => sha };
  assert.deepEqual(inspectMergePlan(input).queue, [12, 42]);
  let calls = 0;
  assert.throws(
    () => inspectMergePlan({ ...input, getMain: () => (++calls === 1 ? sha : head) }),
    /advanced/,
  );
  assert.deepEqual(parseMergeArgs(['--number', '42']), { number: '42' });
  assert.throws(() => parseMergeArgs(['--apply']));
});
