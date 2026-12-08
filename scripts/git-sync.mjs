import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardedExecFileSync as execFileSync, withGitGuard } from './agent-git-guard.mjs';

const mainRef = 'refs/heads/main';
const trackingRef = 'refs/remotes/origin/main';

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
}

function ref(cwd, name) {
  return git(cwd, ['rev-parse', '--verify', name + '^{commit}']).trim();
}

function currentBranch(cwd) {
  try {
    return git(cwd, ['symbolic-ref', '-q', 'HEAD']).trim();
  } catch (error) {
    if (error.status === 1) return null;
    throw error;
  }
}

function operation(cwd) {
  return (
    [
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'rebase-merge',
      'rebase-apply',
      'sequencer',
      'BISECT_START',
      'index.lock',
    ].find((marker) =>
      existsSync(git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', marker]).trim()),
    ) ?? null
  );
}

export function inspectSync(cwd = process.cwd()) {
  const local = ref(cwd, mainRef);
  const tracking = ref(cwd, trackingRef);
  const [ahead, behind] = git(cwd, [
    'rev-list',
    '--left-right',
    '--count',
    local + '...' + tracking,
  ])
    .trim()
    .split(/\s+/)
    .map(Number);
  const branch = currentBranch(cwd);
  const dirty =
    git(cwd, [
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=none',
    ]).length > 0;
  // Hidden index entries can suppress status output. Do not change their flags.
  const hidden = git(cwd, ['ls-files', '-v', '-z'])
    .split('\0')
    .filter((entry) => /^[a-zS] /.test(entry)).length;
  const inProgress = operation(cwd);
  const blockers = [];
  if (branch !== mainRef) blockers.push('not-main-checkout');
  if (dirty) blockers.push('dirty-checkout');
  if (hidden) blockers.push('hidden-index-entries');
  if (inProgress) blockers.push('operation-in-progress');
  if (ahead) blockers.push('local-main-has-unique-commits');
  return { branch, local, tracking, ahead, behind, dirty, hidden, inProgress, blockers };
}

function assertReady(report) {
  if (report.blockers.length)
    throw new Error('Synchronization blocked: ' + report.blockers.join(', '));
}

export function liveMain(cwd = process.cwd()) {
  const output = git(cwd, ['ls-remote', '--exit-code', '--heads', 'origin', mainRef]).trim();
  const match = /^([a-f0-9]{40}|[a-f0-9]{64})\trefs\/heads\/main$/.exec(output);
  if (!match) throw new Error('Origin main could not be verified');
  return match[1];
}

export function verifyBase(cwd = process.cwd()) {
  const tracking = ref(cwd, trackingRef);
  const live = liveMain(cwd);
  if (live !== tracking)
    throw new Error('origin/main is stale; fetch origin main and recheck before starting work');
  return { tracking, live, verified: true };
}

export function syncMain({ cwd = process.cwd(), exclusive = false } = {}) {
  if (!exclusive) throw new Error('Apply requires exclusive access');
  const before = inspectSync(cwd);
  assertReady(before);
  // Fetch only main, without pruning or updating other branches/tags. No force:
  // remote rewrites must be investigated rather than silently accepted.
  git(cwd, [
    '-c',
    'fetch.prune=false',
    '-c',
    'fetch.pruneTags=false',
    'fetch',
    '--no-prune',
    '--no-prune-tags',
    '--no-tags',
    '--no-recurse-submodules',
    '--refmap=',
    'origin',
    mainRef,
  ]);
  const fetched = ref(cwd, 'FETCH_HEAD');
  // Git permits non-fast-forward updates outside refs/heads by default.
  // Validate ancestry ourselves before atomically advancing the tracking ref.
  try {
    git(cwd, ['merge-base', '--is-ancestor', before.tracking, fetched]);
  } catch (error) {
    if (error.status === 1)
      throw new Error('Remote main history was rewritten; manual review required');
    throw error;
  }
  if (liveMain(cwd) !== fetched)
    throw new Error('Remote main changed during fetch; retry after review');
  git(cwd, ['update-ref', '--no-deref', trackingRef, fetched, before.tracking]);
  const evidence = verifyBase(cwd);
  const fresh = inspectSync(cwd);
  assertReady(fresh);
  if (fresh.local !== before.local || fresh.tracking !== evidence.live)
    throw new Error('Local or tracking main changed during synchronization');
  if (fresh.local === fresh.tracking) return { action: 'already-current', before, after: fresh };
  // Use the exact verified commit, not a ref which may advance. Native merge
  // protects worktree/index integrity; never overwrite ignored local files.
  git(cwd, [
    '-c',
    'merge.autostash=false',
    'merge',
    '--ff-only',
    '--no-autostash',
    '--no-overwrite-ignore',
    '--no-edit',
    evidence.live,
  ]);
  const after = inspectSync(cwd);
  if (after.local !== evidence.live)
    throw new Error('Main changed unexpectedly; inspect repository before further work');
  return { action: 'fast-forwarded', before, after };
}

export function parseSyncArgs(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--json'))
    return { action: 'inspect', json: args.length === 1 };
  if (args.length === 1 && args[0] === '--check-base') return { action: 'check-base' };
  if (args.length === 2 && args.includes('--apply') && args.includes('--exclusive'))
    return { action: 'apply', exclusive: true };
  throw new Error('Usage: git:sync [--json | --check-base | --apply --exclusive]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseSyncArgs(process.argv.slice(2));
    const result =
      options.action === 'apply'
        ? withGitGuard({ action: 'maintenance' }, () => syncMain(options))
        : options.action === 'check-base'
          ? verifyBase()
          : inspectSync();
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('Git synchronization failed:', error.message);
    process.exitCode = 1;
  }
}
