import { assertTaskDiffScope } from './agent-git-guard.mjs';
import { isSingleAgentMode } from './git-coordination-mode.mjs';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { withRepositoryLock } from './agent-lock.mjs';
import { readRegistry, registerTask, transferTask, updateTask } from './agent-registry.mjs';
import { githubRepository, parseWorktrees } from './git-hygiene.mjs';
import { verifyMergedHeadChecks } from './git-merge-plan.mjs';
import { finishTask, startTask } from './git-task.mjs';
import { inspectSync, verifyBase } from './git-sync.mjs';

const terminal = new Set(['finished', 'cancelled']);
const registrationKeys = [
  'id',
  'owner',
  'title',
  'scopes',
  'branch',
  'worktree',
  'baseSha',
  'issueNumber',
  'dependencies',
];
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const idPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const mutations = new Set([
  'start',
  'heartbeat',
  'finish',
  'cancel',
  'handoff',
  'reconcile-merged',
]);

function fail(message) {
  throw new Error('Agent CLI: ' + message);
}

function command(cwd, executable, args) {
  return execFileSync(executable, args, {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_OPTIONAL_LOCKS: '0',
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}
const git = (cwd, args) => command(cwd, 'git', args);
function inventory(cwd) {
  return parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain', '-z']));
}

function jsonFile(path) {
  if (!path) fail('JSON file required');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 1024 * 1024) fail('expected bounded regular JSON file');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function registration(path) {
  const task = jsonFile(path);
  if (
    !task ||
    typeof task !== 'object' ||
    Array.isArray(task) ||
    Object.keys(task).length !== registrationKeys.length ||
    !registrationKeys.every((key) => Object.hasOwn(task, key)) ||
    typeof task.title !== 'string' ||
    !task.title.trim() ||
    task.title.length > 200 ||
    /[\x00-\x1f\x7f]/.test(task.title) ||
    typeof task.baseSha !== 'string' ||
    !oid.test(task.baseSha)
  )
    fail('invalid registration file');
  return task;
}

function owned(snapshot, id, owner) {
  const task = snapshot.state.tasks.find((entry) => entry.id === id);
  if (!task || task.owner !== owner) fail('task ownership mismatch');
  if (terminal.has(task.status)) fail('task is terminal');
  return task;
}

function inspectProposal(cwd, proposal, snapshot) {
  const report = inspectTaskConflicts({ cwd, proposal });
  if (report.revision !== snapshot.revision) fail('registry changed during inspection');
  return report;
}

function requireRevision(args, snapshot) {
  if (!args.apply) return;
  if (!args.reviewed || args.revision === undefined)
    fail('apply requires --reviewed and --revision');
  if (args.revision !== snapshot.revision) fail('registry revision changed; repeat dry-run');
}

function report(snapshot, action, extra) {
  return { action, revision: snapshot.revision, generation: snapshot.state.generation, ...extra };
}

function pathContains(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../'));
}

function checkWorktree(cwd, task) {
  const rows = inventory(cwd);
  const matches = rows.filter((row) => row.path === task.worktree && row.branch === task.branch);
  if (
    matches.length !== 1 ||
    matches[0].locked ||
    matches[0].prunable ||
    rows[0]?.path === task.worktree ||
    realpathSync(task.worktree) !== task.worktree
  )
    fail('task worktree is missing, ambiguous, locked or not canonical');
  const top = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  if (realpathSync(top) !== task.worktree) fail('run from the owned task worktree');
  const head = git(cwd, ['rev-parse', 'HEAD']).trim();
  if (
    head !== matches[0].head ||
    git(cwd, ['symbolic-ref', 'HEAD']).trim() !== 'refs/heads/' + task.branch
  )
    fail('task checkout changed');
  git(cwd, ['merge-base', '--is-ancestor', task.baseSha, head]);
  if (task.headSha) git(cwd, ['merge-base', '--is-ancestor', task.headSha, head]);
  const sync = inspectSync(cwd);
  if (sync.hidden || sync.inProgress)
    fail('task has hidden index entries or an in-progress Git operation');
  return { head, dirty: sync.dirty };
}

// A cancelled plan releases only a reservation. Never delete or adopt
// a worktree, branch, PR or other evidence of an already started task.
function verifyUnstartedPlan(cwd, snapshot, task) {
  if (task.status !== 'planned' || task.headSha !== null || task.prNumber !== null)
    fail('cancel supports only an unstarted planned task');
  if (
    snapshot.state.tasks.some(
      (entry) => !terminal.has(entry.status) && entry.dependencies.includes(task.id),
    )
  )
    fail('another nonterminal task depends on this plan');
  if (realpathSync(dirname(task.worktree)) !== dirname(task.worktree))
    fail('worktree parent is not canonical');
  try {
    lstatSync(task.worktree);
    fail('planned worktree path exists; reconcile it first');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (
    inventory(cwd).some(
      (row) =>
        row.branch === task.branch ||
        pathContains(row.path, task.worktree) ||
        pathContains(task.worktree, row.path),
    )
  )
    fail('registered worktree evidence exists; reconcile it first');
  const refs = git(cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
  if (
    refs
      .trim()
      .split('\n')
      .some(
        (ref) =>
          ref === 'refs/heads/' + task.branch ||
          (ref.startsWith('refs/remotes/') &&
            ref.slice('refs/remotes/'.length).split('/').slice(1).join('/') === task.branch),
      )
  )
    fail('local branch or remote-tracking evidence exists');
  verifyNoRemotePublication(cwd, task);
}

function verifyNoRemotePublication(cwd, task) {
  const origins = git(cwd, ['remote', 'get-url', '--all', 'origin']).trim().split('\n');
  const pushes = git(cwd, ['remote', 'get-url', '--push', '--all', 'origin']).trim().split('\n');
  if (origins.length !== 1 || pushes.length !== 1) fail('ambiguous origin');
  const repo = githubRepository(origins[0]);
  if (githubRepository(pushes[0]).toLowerCase() !== repo.toLowerCase())
    fail('origin push and fetch repositories differ');
  if (git(cwd, ['ls-remote', '--heads', 'origin', 'refs/heads/' + task.branch]).trim())
    fail('live remote branch exists');
  const rows = JSON.parse(
    command(cwd, 'gh', [
      'pr',
      'list',
      '--repo',
      repo,
      '--state',
      'all',
      '--head',
      task.branch,
      '--limit',
      '100',
      '--json',
      'number,headRefName',
    ]),
  );
  if (!Array.isArray(rows) || rows.length !== 0)
    fail('PR history or incomplete PR evidence; reconcile manually');
}

function verifyOpenPr(cwd, task, number, head) {
  const origins = git(cwd, ['remote', 'get-url', '--all', 'origin']).trim().split('\n');
  const pushes = git(cwd, ['remote', 'get-url', '--push', '--all', 'origin']).trim().split('\n');
  if (origins.length !== 1 || pushes.length !== 1) fail('ambiguous origin');
  const repo = githubRepository(origins[0]);
  if (githubRepository(pushes[0]).toLowerCase() !== repo.toLowerCase())
    fail('origin push and fetch repositories differ');
  const pr = JSON.parse(
    command(cwd, 'gh', [
      'pr',
      'view',
      String(number),
      '--repo',
      repo,
      '--json',
      'number,state,headRefName,headRefOid,headRepository,baseRefName',
    ]),
  );
  if (
    pr.number !== number ||
    pr.state !== 'OPEN' ||
    pr.baseRefName !== 'main' ||
    pr.headRepository?.nameWithOwner?.toLowerCase() !== repo.toLowerCase() ||
    pr.headRefName !== task.branch ||
    pr.headRefOid !== head
  )
    fail('PR does not match the exact open task head');
  if (
    git(cwd, ['ls-remote', '--heads', 'origin', 'refs/heads/' + task.branch]).trim() !==
    head + '\trefs/heads/' + task.branch
  )
    fail('remote task head changed');
}

function verifyHandoff(cwd, snapshot, task, args) {
  if (
    !['active', 'blocked', 'pr-open'].includes(task.status) ||
    !task.headSha ||
    task.headSha !== args.expectedHead
  )
    fail('handoff requires a started task at its exact recorded head');
  if (!idPattern.test(args.toOwner ?? '') || args.toOwner === task.owner)
    fail('handoff requires a distinct valid new owner');
  const checkout = checkWorktree(cwd, task);
  if (checkout.dirty || checkout.head !== task.headSha)
    fail('handoff requires a clean checkout at the recorded head');
  const base = verifyBase(cwd).live;
  const mergeBase = git(cwd, ['merge-base', base, checkout.head]).trim();
  assertTaskDiffScope({ cwd, base: mergeBase, head: checkout.head, scopes: task.scopes });
  if (task.prNumber === null) verifyNoRemotePublication(cwd, task);
  else verifyOpenPr(cwd, task, task.prNumber, checkout.head);
  const conflicts = inspectProposal(cwd, task, snapshot);
  if (conflicts.status === 'blocked') return conflicts;
  const fresh = checkWorktree(cwd, task);
  if (fresh.dirty || fresh.head !== checkout.head || verifyBase(cwd).live !== base)
    fail('handoff evidence changed; review again');
  return conflicts;
}

function doctor(cwd, snapshot) {
  const active = snapshot.state.tasks.filter((task) => !terminal.has(task.status));
  const rows = inventory(cwd);
  const issues = [];
  if (snapshot.revision === null) issues.push({ code: 'registry-absent' });
  for (const row of rows.slice(1)) {
    if (!active.some((task) => task.worktree === row.path && task.branch === row.branch))
      issues.push({ code: 'unregistered-worktree', path: row.path, branch: row.branch });
  }
  for (const task of active) {
    const row = rows.find((entry) => entry.path === task.worktree && entry.branch === task.branch);
    if (!row && task.status !== 'planned')
      issues.push({ code: 'missing-task-worktree', taskId: task.id });
    if (row && (row.locked || row.prunable))
      issues.push({ code: 'worktree-review', taskId: task.id });
    if (row && task.headSha && row.head !== task.headSha)
      issues.push({ code: 'head-differs', taskId: task.id });
    const conflicts = inspectProposal(cwd, task, snapshot);
    if (conflicts.conflicts.length)
      issues.push({
        code: 'registered-conflicts',
        taskId: task.id,
        conflicts: conflicts.conflicts,
      });
  }
  if (readRegistry({ cwd }).revision !== snapshot.revision)
    fail('registry changed during diagnosis');
  return report(snapshot, 'doctor', {
    status: issues.length ? 'review' : 'no-local-findings',
    issues,
  });
}

function verifyMergedReconciliation(cwd, snapshot, task, { expectedHead, mergeCommit }) {
  if (!oid.test(expectedHead ?? '') || !oid.test(mergeCommit ?? ''))
    fail('reconciliation requires full expected HEAD and merge commit SHAs');
  if (task.status !== 'pr-open' || !task.headSha || !task.prNumber || task.headSha === expectedHead)
    fail('reconciliation requires a stale recorded head on a PR-open task');
  if (
    snapshot.state.tasks.some(
      (entry) => !terminal.has(entry.status) && entry.dependencies.includes(task.id),
    )
  )
    fail('active dependent task requires separate review');

  const checkout = checkWorktree(cwd, task);
  if (checkout.dirty || ![task.headSha, expectedHead].includes(checkout.head))
    fail('reconciliation requires a clean owned checkout at the recorded or merged head');
  const plan = finishTask({ cwd, number: task.prNumber });
  if (
    plan.name !== task.branch ||
    plan.local !== checkout.head ||
    plan.mergedHead !== expectedHead ||
    plan.mergeCommit !== mergeCommit ||
    plan.blockers.includes('open-pr-present') ||
    (plan.remote && plan.remote !== expectedHead)
  )
    fail('merged PR does not match reviewed reconciliation evidence');

  git(cwd, ['merge-base', '--is-ancestor', task.headSha, expectedHead]);
  const parents = git(cwd, ['show', '-s', '--format=%P', mergeCommit]).trim().split(' ');
  if (parents.length !== 1 || !oid.test(parents[0]))
    fail('reconciliation requires a single-parent squash commit');
  const [parent] = parents;
  git(cwd, ['merge-base', '--is-ancestor', parent, expectedHead]);
  const tree = (commit) => git(cwd, ['rev-parse', commit + '^{tree}']).trim();
  if (tree(expectedHead) !== tree(mergeCommit)) fail('merged head and squash commit trees differ');
  assertTaskDiffScope({ cwd, base: parent, head: expectedHead, scopes: task.scopes });
  assertTaskDiffScope({ cwd, base: parent, head: mergeCommit, scopes: task.scopes });

  const checks = verifyMergedHeadChecks({
    cwd,
    repo: plan.repository,
    number: task.prNumber,
    sha: expectedHead,
    branch: task.branch,
  });
  const fresh = checkWorktree(cwd, task);
  const confirmed = finishTask({ cwd, number: task.prNumber });
  if (
    fresh.dirty ||
    fresh.head !== checkout.head ||
    confirmed.local !== plan.local ||
    confirmed.repository !== plan.repository ||
    confirmed.main !== plan.main ||
    confirmed.name !== plan.name ||
    confirmed.mergedHead !== expectedHead ||
    confirmed.mergeCommit !== mergeCommit ||
    confirmed.remote !== plan.remote ||
    confirmed.blockers.includes('open-pr-present')
  )
    fail('task or merge evidence changed during reconciliation');
  return {
    prNumber: task.prNumber,
    main: plan.main,
    recordedHead: task.headSha,
    checkoutHead: checkout.head,
    mergedHead: expectedHead,
    mergeCommit,
    checks,
  };
}

export function runAgentCommand(args, { cwd = process.cwd() } = {}) {
  const { action } = args;
  if (!['status', 'doctor', 'check', ...mutations].includes(action)) fail('unknown action');
  if (isSingleAgentMode(cwd) && !['status', 'doctor'].includes(action))
    fail('Agent Registry retired; use single-agent GitHub Flow');
  return withRepositoryLock({ cwd, mode: args.apply ? 'exclusive' : 'shared' }, () => {
    const snapshot = readRegistry({ cwd });
    if (action === 'status')
      return report(snapshot, 'status', {
        initialized: snapshot.revision !== null,
        tasks: snapshot.state.tasks,
      });
    if (action === 'doctor') return doctor(cwd, snapshot);
    requireRevision(args, snapshot);
    if (action === 'check' || action === 'start') {
      const task = args.file
        ? { ...registration(args.file), prNumber: null }
        : owned(snapshot, args.id, args.owner);
      const conflicts = inspectProposal(cwd, task, snapshot);
      if (action === 'check') return { action, ...conflicts };
      if (snapshot.state.tasks.some((entry) => entry.id === task.id))
        fail('task ID already exists');
      if (conflicts.status === 'blocked') return { action, ...conflicts };
      if (realpathSync(dirname(task.worktree)) !== dirname(task.worktree))
        fail('worktree parent must be canonical');
      if (
        inventory(cwd).some(
          (row) => pathContains(row.path, task.worktree) || pathContains(task.worktree, row.path),
        )
      )
        fail('worktree path overlaps a registered checkout');
      const start = startTask({ cwd, name: task.branch, path: task.worktree });
      if (start.base !== task.baseSha) fail('registration base is not current main');
      if (!args.apply)
        return report(snapshot, 'start-plan', {
          task,
          conflicts: conflicts.conflicts,
          status: 'planned',
        });
      const { prNumber: _pr, ...record } = task;
      const next = registerTask({ cwd, expectedRevision: conflicts.revision, task: record });
      return report(next, 'registered', {
        task: next.state.tasks.find((entry) => entry.id === task.id),
      });
    }
    const task = owned(snapshot, args.id, args.owner);
    if (action === 'handoff') {
      const conflicts = verifyHandoff(cwd, snapshot, task, args);
      if (conflicts.status === 'blocked') return { action, ...conflicts };
      const evidence = {
        taskId: task.id,
        fromOwner: task.owner,
        toOwner: args.toOwner,
        headSha: task.headSha,
        branch: task.branch,
        worktree: task.worktree,
        baseSha: task.baseSha,
        scopes: task.scopes,
        prNumber: task.prNumber,
        status: task.status,
      };
      if (!args.apply) return report(snapshot, 'handoff-plan', evidence);
      const next = transferTask({
        cwd,
        expectedRevision: snapshot.revision,
        id: task.id,
        owner: task.owner,
        toOwner: args.toOwner,
        expectedHead: args.expectedHead,
      });
      return report(next, 'handed-off', {
        fromOwner: task.owner,
        task: next.state.tasks.find((entry) => entry.id === task.id),
      });
    }
    let changes;
    let evidence;
    if (action === 'reconcile-merged') {
      evidence = verifyMergedReconciliation(cwd, snapshot, task, args);
      changes = { headSha: evidence.mergedHead, status: 'finished' };
    } else if (action === 'cancel') {
      verifyUnstartedPlan(cwd, snapshot, task);
      changes = { status: 'cancelled' };
    } else if (action === 'heartbeat') {
      const checkout = checkWorktree(cwd, task);
      const scopes = args.scopesFile ? jsonFile(args.scopesFile) : task.scopes;
      if (!Array.isArray(scopes) || !task.scopes.every((scope) => scopes.includes(scope)))
        fail('scope claims cannot be removed by heartbeat');
      const number = args.prNumber ?? task.prNumber;
      if (task.prNumber !== null && number !== task.prNumber)
        fail('published PR identity cannot be replaced');
      if (number !== null) {
        if (checkout.dirty) fail('PR heartbeat requires a clean task checkout');
        const base = git(cwd, ['merge-base', verifyBase(cwd).live, checkout.head]).trim();
        assertTaskDiffScope({ cwd, base, head: checkout.head, scopes });
        verifyOpenPr(cwd, task, number, checkout.head);
      }
      const conflicts = inspectProposal(cwd, { ...task, scopes, prNumber: number }, snapshot);
      if (conflicts.status === 'blocked') return { action, ...conflicts };
      // A planned record must first become active; attach a PR in a later heartbeat.
      if (task.status === 'planned' && number !== null)
        fail('activate the planned task before recording its PR');
      changes = {
        scopes,
        headSha: checkout.head,
        prNumber: number,
        status: args.blocked ? 'blocked' : number !== null ? 'pr-open' : 'active',
      };
    } else {
      const checkout = checkWorktree(cwd, task);
      if (!task.prNumber || !task.headSha || task.status === 'planned')
        fail('record the task PR before finishing');
      if (checkout.dirty || checkout.head !== task.headSha)
        fail('finish requires clean checkout at recorded head');
      const plan = finishTask({ cwd, number: task.prNumber });
      if (
        plan.name !== task.branch ||
        plan.mergedHead !== task.headSha ||
        plan.local !== task.headSha ||
        plan.blockers.includes('open-pr-present') ||
        plan.blockers.includes('local-tip-differs') ||
        (plan.remote && plan.remote !== task.headSha)
      )
        fail('merged PR does not match the recorded task');
      const fresh = checkWorktree(cwd, task);
      if (fresh.dirty || fresh.head !== task.headSha) fail('task changed during finish');
      verifyBase(cwd);
      changes = { status: 'finished' };
    }
    if (!args.apply)
      return report(snapshot, action + '-plan', { taskId: task.id, changes, evidence });
    const next = updateTask({
      cwd,
      expectedRevision: snapshot.revision,
      id: task.id,
      owner: task.owner,
      changes,
    });
    return report(
      next,
      action === 'reconcile-merged'
        ? 'reconciled'
        : action === 'finish'
          ? 'finished'
          : action === 'cancel'
            ? 'cancelled'
            : 'updated',
      {
        task: next.state.tasks.find((entry) => entry.id === task.id),
        evidence,
      },
    );
  });
}

export function parseAgentArgs(argv) {
  const [action, ...flags] = argv;
  const common = ['--apply', '--reviewed', '--revision'];
  const allowed = {
    status: [],
    doctor: [],
    check: ['--file', '--id', '--owner'],
    start: ['--file', ...common],
    heartbeat: ['--id', '--owner', '--pr', '--scopes-file', '--blocked', ...common],
    finish: ['--id', '--owner', ...common],
    'reconcile-merged': ['--id', '--owner', '--expected-head', '--merge-commit', ...common],
    cancel: ['--id', '--owner', ...common],
    handoff: ['--id', '--owner', '--to-owner', '--expected-head', ...common],
  }[action];
  if (!allowed || !Array.isArray(allowed))
    fail(
      'expected status, doctor, check, start, heartbeat, finish, cancel, handoff or reconcile-merged',
    );
  const values = new Map();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (!allowed.includes(flag) || values.has(flag)) fail('unknown or duplicate flag ' + flag);
    if (['--apply', '--reviewed', '--blocked'].includes(flag)) values.set(flag, true);
    else {
      const value = flags[++i];
      if (!value || value.startsWith('--')) fail('missing value for ' + flag);
      values.set(flag, value);
    }
  }
  const file = values.get('--file'),
    id = values.get('--id'),
    owner = values.get('--owner');
  if (action === 'start' && !file) fail('--file required');
  if (
    ['heartbeat', 'finish', 'cancel', 'handoff', 'reconcile-merged'].includes(action) ||
    (action === 'check' && !file)
  ) {
    if (!idPattern.test(id ?? '') || !idPattern.test(owner ?? ''))
      fail('valid --id and --owner required');
  }
  const toOwner = values.get('--to-owner');
  const expectedHead = values.get('--expected-head');
  const mergeCommit = values.get('--merge-commit');
  if (
    action === 'reconcile-merged' &&
    (!oid.test(expectedHead ?? '') || !oid.test(mergeCommit ?? ''))
  )
    fail('reconciliation requires full --expected-head and --merge-commit SHAs');
  if (
    action === 'handoff' &&
    (!idPattern.test(toOwner ?? '') || toOwner === owner || !oid.test(expectedHead ?? ''))
  )
    fail('handoff requires a distinct --to-owner and full --expected-head SHA');
  if (file && (id || owner)) fail('use --file or task identity, not both');
  const apply = values.has('--apply');
  const reviewed = values.has('--reviewed');
  const raw = values.get('--revision');
  if (apply && (!reviewed || (raw !== 'absent' && !oid.test(raw ?? ''))))
    fail('apply requires --reviewed and --revision (absent or full SHA)');
  if (!apply && (reviewed || raw !== undefined)) fail('review flags require --apply');
  const pr = values.get('--pr');
  if (pr !== undefined && (!/^[1-9][0-9]*$/.test(pr) || !Number.isSafeInteger(Number(pr))))
    fail('invalid PR number');
  return {
    action,
    file,
    id,
    owner,
    toOwner,
    expectedHead,
    mergeCommit,
    apply,
    reviewed,
    revision: raw === 'absent' ? null : raw,
    prNumber: pr === undefined ? undefined : Number(pr),
    scopesFile: values.get('--scopes-file'),
    blocked: values.has('--blocked'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runAgentCommand(parseAgentArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'blocked' || result.status === 'review') process.exitCode = 2;
  } catch (error) {
    console.error('Agent coordination failed:', error.message);
    process.exitCode = 1;
  }
}
