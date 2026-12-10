import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubRepository } from './git-hygiene.mjs';
import { liveMain } from './git-sync.mjs';

const workflows = [
  { file: 'ci.yml', name: 'CI', id: 416593012 },
  { file: 'web-integration.yml', name: 'Web / Integration E2E', id: 418574699 },
];
const required = new Map([
  ['Quality / Node 24', workflows[0]],
  ['API e2e / PostgreSQL 17', workflows[0]],
  ['Web / Real API and PostgreSQL', workflows[1]],
]);
const fields =
  'number,url,state,baseRefName,baseRefOid,headRefName,headRefOid,headRepository,isCrossRepository,isDraft,mergeStateStatus,mergeable,reviewDecision,statusCheckRollup';
const oid = /^[a-f0-9]{40}$/;

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C', GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const gh = (cwd, args) => JSON.parse(run('gh', args, cwd));

function repository(cwd) {
  const urls = run('git', ['remote', 'get-url', '--all', 'origin'], cwd).split('\n');
  if (urls.length !== 1) throw new Error('Expected exactly one origin fetch URL');
  return githubRepository(urls[0]);
}

export function inspectRules(rules, settings) {
  if (!Array.isArray(rules)) throw new Error('Invalid rules response');
  const gates = rules.filter((rule) => rule.type === 'required_status_checks');
  const checks = gates.flatMap((rule) => rule.parameters?.required_status_checks ?? []);
  const names = new Set(checks.map((check) => check.context));
  const blockers = [];
  for (const type of ['deletion', 'non_fast_forward', 'pull_request']) {
    if (!rules.some((rule) => rule.type === type)) blockers.push('missing-rule:' + type);
  }
  if (
    !gates.length ||
    !gates.every(
      (rule) =>
        rule.parameters?.strict_required_status_checks_policy === true &&
        rule.parameters?.do_not_enforce_on_create === false,
    )
  )
    blockers.push('strict-check-policy-changed');
  if (
    names.size !== required.size ||
    [...required.keys()].some((name) => !names.has(name)) ||
    checks.some((check) => check.integration_id !== 15368)
  )
    blockers.push('required-check-contract-changed');
  if (
    settings?.allow_squash_merge !== true ||
    settings?.allow_merge_commit !== false ||
    settings?.allow_rebase_merge !== false ||
    settings?.allow_auto_merge !== false
  )
    blockers.push('merge-settings-changed');
  if (rules.some((rule) => rule.type === 'merge_queue'))
    blockers.push('merge-queue-policy-requires-review');
  return {
    blockers,
    requiredChecks: [...names],
    strict:
      gates.length > 0 &&
      gates.every((rule) => rule.parameters?.strict_required_status_checks_policy === true),
  };
}

export function mainRunStatus(payload, workflow, repo, sha) {
  if (
    !Array.isArray(payload?.workflow_runs) ||
    payload.total_count !== payload.workflow_runs.length
  )
    throw new Error('Incomplete main workflow evidence: ' + workflow.name);
  const rows = payload.workflow_runs;
  if (
    rows.some(
      (run) =>
        run.workflow_id !== workflow.id ||
        run.repository?.full_name?.toLowerCase() !== repo.toLowerCase() ||
        run.head_sha !== sha ||
        run.head_branch !== 'main' ||
        run.event !== 'push' ||
        !Number.isSafeInteger(run.id) ||
        run.id <= 0,
    )
  )
    throw new Error('Unexpected main workflow evidence: ' + workflow.name);
  const latest = [...rows].sort((a, b) => b.id - a.id)[0];
  return {
    workflow: workflow.name,
    runId: latest?.id ?? null,
    url: latest?.html_url ?? null,
    status: !latest
      ? 'missing'
      : latest.status !== 'completed'
        ? 'pending'
        : latest.conclusion === 'success'
          ? 'green'
          : 'failed',
    conclusion: latest?.conclusion ?? null,
  };
}

function checkRunId(check, repo) {
  const prefix = 'https://github.com/' + repo.toLowerCase() + '/actions/runs/';
  const url = check.detailsUrl ?? '';
  if (!url.toLowerCase().startsWith(prefix)) return null;
  const match = /^(\d+)\/job\/\d+$/.exec(url.slice(prefix.length));
  const id = Number(match?.[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function assessPr({ pr, repo, sha, policy, mainRuns, getRun }) {
  if (!oid.test(pr.headRefOid ?? '') || !Number.isSafeInteger(pr.number))
    throw new Error('Invalid PR evidence');
  const blockers = [...policy.blockers];
  if (pr.state !== 'OPEN') blockers.push('not-open');
  if (pr.isDraft !== false) blockers.push('draft');
  if (pr.baseRefName !== 'main') blockers.push('not-targeting-main');
  if (
    pr.isCrossRepository !== false ||
    pr.headRepository?.nameWithOwner?.toLowerCase() !== repo.toLowerCase()
  )
    blockers.push('cross-repository');
  if (pr.baseRefOid !== sha) blockers.push('base-snapshot-stale');
  if (pr.mergeStateStatus !== 'CLEAN' || pr.mergeable !== 'MERGEABLE')
    blockers.push('github-merge-state:' + pr.mergeStateStatus);
  if (['CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(pr.reviewDecision))
    blockers.push('review-blocked');
  if (mainRuns.some((run) => run.status !== 'green')) blockers.push('current-main-not-green');
  if (!Array.isArray(pr.statusCheckRollup)) throw new Error('Invalid PR check rollup');
  const checks = pr.statusCheckRollup;
  const results = [];
  for (const [name, workflow] of required) {
    const matches = checks.filter((check) => check.name === name);
    const check = matches[0];
    let status = 'missing-or-ambiguous';
    if (matches.length === 1) {
      if (check.workflowName !== workflow.name) status = 'unexpected-workflow';
      else if (check.status !== 'COMPLETED') status = 'pending';
      else if (check.conclusion !== 'SUCCESS') status = 'failed';
      else {
        const id = checkRunId(check, repo);
        const run = id && getRun(id);
        status =
          run &&
          run.id === id &&
          run.workflow_id === workflow.id &&
          run.event === 'pull_request' &&
          run.repository?.full_name?.toLowerCase() === repo.toLowerCase() &&
          run.head_sha === pr.headRefOid &&
          run.head_branch === pr.headRefName &&
          run.status === 'completed' &&
          run.conclusion === 'success'
            ? 'green'
            : 'unverified-run';
      }
    }
    if (status !== 'green') blockers.push('required-check:' + name + ':' + status);
    results.push({ name, status, url: check?.detailsUrl ?? null });
  }
  const other = checks.filter((check) => !required.has(check.name));
  const failed = other.filter(
    (check) =>
      ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(
        check.conclusion,
      ) || ['FAILURE', 'ERROR'].includes(check.state),
  );
  const pending = other.filter((check) =>
    check.status
      ? check.status !== 'COMPLETED'
      : check.state === 'PENDING' || check.state === 'EXPECTED',
  );
  if (failed.length) blockers.push('other-checks-failed');
  if (pending.length) blockers.push('other-checks-pending');
  return {
    number: pr.number,
    url: pr.url,
    head: pr.headRefOid,
    base: pr.baseRefOid,
    status: blockers.length ? 'blocked' : 'ready-for-owner-review',
    blockers,
    requiredChecks: results,
    failedChecks: failed.map((check) => ({
      name: check.name ?? check.context,
      url: check.detailsUrl ?? check.targetUrl ?? null,
    })),
    pendingChecks: pending.map((check) => check.name ?? check.context),
  };
}

export function verifyMergedHeadChecks({ cwd, repo, number, sha, branch, github = gh }) {
  const checks = github(cwd, [
    'pr',
    'checks',
    String(number),
    '--repo',
    repo,
    '--required',
    '--json',
    'name,state,link',
  ]);
  if (!Array.isArray(checks) || checks.length !== required.size)
    throw new Error('Missing or unexpected required checks on the merged PR');
  return workflows.map((workflow) => {
    const runs = github(cwd, [
      'run',
      'list',
      '--repo',
      repo,
      '--workflow',
      String(workflow.id),
      '--event',
      'pull_request',
      '--commit',
      sha,
      '--limit',
      '1',
      '--json',
      'databaseId',
    ]);
    const runId = runs[0]?.databaseId;
    if (!Number.isSafeInteger(runId) || runId < 1)
      throw new Error('Missing exact-head workflow: ' + workflow.name);
    const run = github(cwd, [
      'run',
      'view',
      String(runId),
      '--repo',
      repo,
      '--json',
      'headSha,headBranch,event,status,conclusion,jobs',
    ]);
    const names = [...required].filter(([, source]) => source === workflow).map(([name]) => name);
    if (
      run.headSha !== sha ||
      run.headBranch !== branch ||
      run.event !== 'pull_request' ||
      run.status !== 'completed' ||
      run.conclusion !== 'success' ||
      !Array.isArray(run.jobs) ||
      names.some((name) => {
        const jobs = run.jobs.filter((job) => job.name === name);
        const attached = checks.filter((check) => check.name === name);
        const prefix = 'https://github.com/' + repo + '/actions/runs/' + runId + '/job/';
        const link = attached[0]?.link;
        return (
          jobs.length !== 1 ||
          jobs[0].status !== 'completed' ||
          jobs[0].conclusion !== 'success' ||
          attached.length !== 1 ||
          attached[0].state !== 'SUCCESS' ||
          typeof link !== 'string' ||
          !link.startsWith(prefix) ||
          !/^[1-9][0-9]*$/.test(link.slice(prefix.length))
        );
      })
    )
      throw new Error('Required exact-head checks are not green: ' + workflow.name);
    return { workflow: workflow.name, runId, requiredChecks: names };
  });
}

export function inspectMergePlan({
  cwd = process.cwd(),
  number,
  github = gh,
  getRepository = repository,
  getMain = liveMain,
} = {}) {
  if (
    number !== undefined &&
    (!/^[1-9][0-9]*$/.test(String(number)) || !Number.isSafeInteger(Number(number)))
  )
    throw new Error('Expected a positive PR number');
  const repo = getRepository(cwd);
  const sha = getMain(cwd);
  if (!oid.test(sha)) throw new Error('Invalid live main SHA');
  const api = (path) => github(cwd, ['api', 'repos/' + repo + path]);
  const policy = inspectRules(api('/rules/branches/main'), api(''));
  const mainRuns = workflows.map((workflow) =>
    mainRunStatus(
      api(
        '/actions/workflows/' +
          workflow.file +
          '/runs?branch=main&event=push&head_sha=' +
          sha +
          '&per_page=100',
      ),
      workflow,
      repo,
      sha,
    ),
  );
  const read = (id) => github(cwd, ['pr', 'view', String(id), '--repo', repo, '--json', fields]);
  const prs =
    number !== undefined
      ? [read(number)]
      : github(cwd, [
          'pr',
          'list',
          '--repo',
          repo,
          '--state',
          'open',
          '--limit',
          '100',
          '--json',
          fields,
        ]);
  if (
    !Array.isArray(prs) ||
    prs.length >= 100 ||
    (number !== undefined && prs[0]?.number !== Number(number))
  )
    throw new Error('Incomplete or mismatched PR inventory');
  const cache = new Map();
  const getRun = (id) => {
    if (!cache.has(id)) cache.set(id, api('/actions/runs/' + id));
    return cache.get(id);
  };
  const reports = prs.map((pr) => assessPr({ pr, repo, sha, policy, mainRuns, getRun }));
  if (getMain(cwd) !== sha) throw new Error('Main advanced during inspection; repeat');
  // Recheck identity and GitHub merge state for any apparently ready PR.
  for (const report of reports.filter((entry) => entry.status === 'ready-for-owner-review')) {
    const fresh = read(report.number);
    const original = prs.find((pr) => pr.number === report.number);
    if (JSON.stringify(fresh) !== JSON.stringify(original)) {
      report.status = 'blocked';
      report.blockers.push('pr-snapshot-changed');
    }
  }
  const queue = reports
    .filter((report) => report.status === 'ready-for-owner-review')
    .sort((a, b) => a.number - b.number)
    .map((report) => report.number);
  return {
    action: 'merge-review-plan',
    repository: repo,
    main: sha,
    policy,
    mainRuns,
    pullRequests: reports,
    queue,
    next: queue.length
      ? 'Owner may review first candidate; recheck after every merge'
      : 'Resolve blockers; rerun failed jobs only after the workflow completes',
  };
}

export function parseMergeArgs(args) {
  if (!args.length) return {};
  if (args.length === 2 && args[0] === '--number' && /^[1-9][0-9]*$/.test(args[1]))
    return { number: args[1] };
  throw new Error('Usage: git:merge-plan [--number PR]; read-only');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(inspectMergePlan(parseMergeArgs(process.argv.slice(2))), null, 2));
  } catch (error) {
    console.error('Merge review failed:', error.message);
    process.exitCode = 1;
  }
}
