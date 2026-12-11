import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { isTaskScope, readRegistry } from './agent-registry.mjs';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { withRepositoryLock } from './agent-lock.mjs';
import { isSingleAgentMode } from './git-coordination-mode.mjs';

const terminal = new Set(['finished', 'cancelled']);
let lockedRunner = null;

function fail(message) {
  throw new Error('Agent Git guard: ' + message);
}

// Internal synchronous adapter: only direct children that retain fd 3
// keep the lock after parent death. No detached subprocesses.
export function guardedExecFileSync(command, args, options) {
  if (!lockedRunner) return execFileSync(command, args, options);
  const result = lockedRunner(command, args, {
    cwd: options.cwd,
    input: options.input,
    timeoutMs: options.timeout ?? 300000,
    env: options.env,
  });
  if (result.error || result.status !== 0) {
    const error = result.error ?? new Error(command + ' failed: ' + (result.stderr ?? '').trim());
    error.status = result.status;
    error.stdout = result.stdout;
    error.stderr = result.stderr;
    throw error;
  }
  return result.stdout;
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  });
}

function claim(snapshot, identity) {
  const task = snapshot.state.tasks.find((entry) => entry.id === identity.id);
  if (!task || terminal.has(task.status) || task.owner !== identity.owner)
    fail('active task identity required; set OVRANTO_AGENT_TASK_ID and OVRANTO_AGENT_OWNER');
  return task;
}

function conflicts(cwd, snapshot, task) {
  const report = inspectTaskConflicts({ cwd, proposal: task });
  if (report.revision !== snapshot.revision || report.status !== 'no-registered-conflict')
    fail('registered task conflict or changed registry; run agent:check');
}

// Compare literal Git paths case-sensitively. A conservative conflict
// comparison may consider aliases equal, but a write claim must cover the
// exact tracked path. No glob expansion or rename detection.
export function assertTaskDiffScope({ cwd, base, head, scopes }) {
  if (
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)
  )
    fail('full base and head object IDs required');
  if (!Array.isArray(scopes) || !scopes.length || !scopes.every(isTaskScope))
    fail('invalid registered scopes');
  git(cwd, ['merge-base', '--is-ancestor', base, head]);
  const paths = git(cwd, [
    'diff',
    '--no-renames',
    '--no-ext-diff',
    '--ignore-submodules=none',
    '--name-only',
    '-z',
    base,
    head,
    '--',
  ])
    .split('\0')
    .filter(Boolean);
  if (paths.some((path) => path.includes('\ufffd')))
    fail('non-canonical path encoding requires review');
  const outside = paths.filter(
    (path) =>
      !scopes.some((scope) => scope === '.' || path === scope || path.startsWith(scope + '/')),
  );
  if (outside.length)
    fail('paths outside registered scope: ' + JSON.stringify(outside.slice(0, 20)));
  return paths;
}

// Called only at the operator CLI boundary. Keep the lock across the entire
// check and operation, not just the registry read. Imported low-level Git
// functions remain internal primitives and do not acquire a nested lock.
export function withGitGuard(
  {
    cwd = process.cwd(),
    action,
    name,
    path,
    expectedHead,
    identity = { id: process.env.OVRANTO_AGENT_TASK_ID, owner: process.env.OVRANTO_AGENT_OWNER },
  },
  operation,
) {
  if (
    ![
      'start',
      'publish',
      'resume-publication',
      'update-pr',
      'maintenance',
      'stack-promote',
    ].includes(action)
  )
    fail('unknown guarded action');
  return withRepositoryLock({ cwd, mode: 'exclusive' }, ({ run }) => {
    if (isSingleAgentMode(cwd)) {
      if (['update-pr', 'resume-publication', 'stack-promote'].includes(action))
        fail('registered lifecycle retired; use ordinary single-agent GitHub Flow');
      if (action === 'start' || action === 'publish') {
        if (lockedRunner) fail('nested guarded Git operation');
        lockedRunner = run;
        try {
          return operation({ task: null, revision: null });
        } finally {
          lockedRunner = null;
        }
      }
      // Keep the historical claim protections for destructive local maintenance.
    }
    const snapshot = readRegistry({ cwd });
    const active = snapshot.state.tasks.filter((task) => !terminal.has(task.status));
    let task = null;
    if (action === 'maintenance' || action === 'stack-promote') {
      if (active.length)
        fail('maintenance requires no active registered claims; review agent:status');
      if (action === 'stack-promote' && snapshot.revision !== null)
        fail('stack promotion requires a separate registered-task reconciliation procedure');
    } else if (snapshot.revision !== null) {
      task = claim(snapshot, identity);
      conflicts(cwd, snapshot, task);
      if (action === 'start') {
        if (task.status !== 'planned' || task.branch !== name || task.worktree !== resolve(path))
          fail('start must match the planned branch and worktree');
        if (path !== task.worktree) fail('start requires exact canonical worktree path');
        if (realpathSync(resolve(path, '..')) !== resolve(path, '..'))
          fail('worktree parent must be canonical');
      } else {
        if (!['active', 'pr-open'].includes(task.status))
          fail('publication requires an active task');
        const root = realpathSync(git(cwd, ['rev-parse', '--show-toplevel']).trim());
        const branch = git(cwd, ['symbolic-ref', 'HEAD']).trim();
        const head = git(cwd, ['rev-parse', 'HEAD']).trim();
        if (
          root !== task.worktree ||
          branch !== 'refs/heads/' + task.branch ||
          (!['update-pr', 'resume-publication'].includes(action) && head !== task.headSha)
        )
          fail('checkout or HEAD differs from recorded task; run agent:heartbeat');
        if (action === 'resume-publication') {
          if (task.status !== 'active' || task.prNumber !== null || task.headSha !== expectedHead)
            fail('resume requires an active claim without a PR and exact recorded previous head');
          git(cwd, ['merge-base', '--is-ancestor', expectedHead, head]);
        }
        if (action === 'update-pr') {
          if (task.status !== 'pr-open' || !task.prNumber || task.headSha !== expectedHead)
            fail('update requires the recorded open PR and exact previous head');
          git(cwd, ['merge-base', '--is-ancestor', expectedHead, head]);
        }
      }
    } else if (
      ['update-pr', 'resume-publication'].includes(action) ||
      identity.id ||
      identity.owner
    ) {
      fail('task identity supplied but registry is absent');
    }
    if (readRegistry({ cwd }).revision !== snapshot.revision)
      fail('registry changed before operation');
    // The runner passes the descriptor to the synchronous operation process.
    // The inner process can still fail; no automatic replay or rollback.
    if (lockedRunner) fail('nested guarded Git operation');
    lockedRunner = run;
    try {
      return operation({ task, revision: snapshot.revision });
    } finally {
      lockedRunner = null;
    }
  });
}
