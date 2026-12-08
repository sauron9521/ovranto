import { guardedExecFileSync as execFileSync } from './agent-git-guard.mjs';

const mainRef = 'refs/remotes/origin/main';
const candidateStatuses = new Set(['candidate-ancestor', 'candidate-merged-pr']);

function git(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
  }).trimEnd();
}

export function parseMutationArgs(args) {
  const [command, ...flags] = args;
  if (!['cleanup', 'restore'].includes(command)) throw new Error('Unknown mutation command');
  const values = {};
  const switches = new Set();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (['--apply', '--github', '--exclusive'].includes(flag)) {
      if (switches.has(flag)) throw new Error('Duplicate flag: ' + flag);
      switches.add(flag);
    } else if (['--branch', '--sha'].includes(flag)) {
      if (values[flag] !== undefined || !flags[i + 1] || flags[i + 1].startsWith('-')) {
        throw new Error('Missing or duplicate value: ' + flag);
      }
      values[flag] = flags[++i];
    } else throw new Error('Unknown flag: ' + flag);
  }
  if (
    !switches.has('--exclusive') ||
    !values['--branch'] ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(values['--sha'] ?? '')
  ) {
    throw new Error('Mutation requires --exclusive, --branch NAME and --sha FULL_OID');
  }
  if (command === 'cleanup' && (!switches.has('--apply') || !switches.has('--github'))) {
    throw new Error('Cleanup requires --apply and --github');
  }
  if (command === 'restore' && (switches.has('--apply') || switches.has('--github'))) {
    throw new Error('Restore does not accept --apply or --github');
  }
  return { command, name: values['--branch'], sha: values['--sha'] };
}

function refs(cwd, name, sha) {
  if (
    name === 'main' ||
    !name ||
    name.startsWith('-') ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)
  ) {
    throw new Error('Protected or invalid branch / object ID');
  }
  const branch = 'refs/heads/' + name;
  git(cwd, ['check-ref-format', branch]);
  const backup = 'refs/ovranto/cleanup/' + sha + '/' + name;
  git(cwd, ['check-ref-format', backup]);
  return { branch, backup };
}

function assertUnregistered(cwd, name) {
  const entries = git(cwd, ['worktree', 'list', '--porcelain', '-z']).split('\0');
  if (entries.includes('branch refs/heads/' + name)) {
    throw new Error('Branch is registered in a worktree; no changes made');
  }
}

function assertDirectRef(cwd, ref) {
  const rows = git(cwd, ['for-each-ref', '--format=%(refname)%09%(symref)', ref]);
  if (
    rows
      .split('\n')
      .some((row) => row.startsWith(ref + '\t') && row.slice(ref.length + 1).length > 0)
  ) {
    throw new Error('Symbolic refs are not supported');
  }
}

function transaction(cwd, commands) {
  git(
    cwd,
    ['update-ref', '--stdin'],
    [
      'start',
      ...commands.flatMap((command) => ['option no-deref', command]),
      'prepare',
      'commit',
      '',
    ].join('\n'),
  );
}

export function archiveBranch({ cwd = process.cwd(), name, sha, inspect }) {
  const { branch, backup } = refs(cwd, name, sha);
  const report = inspect({ cwd, github: true });
  const candidate = report.branches.find((entry) => entry.name === name);
  if (!report.liveVerified || !candidateStatuses.has(candidate?.status) || candidate.sha !== sha) {
    throw new Error('Branch is not an exact live cleanup candidate; no changes made');
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(report.trackingMain))
    throw new Error('Invalid tracking main evidence');
  assertUnregistered(cwd, name);
  assertDirectRef(cwd, branch);
  assertDirectRef(cwd, backup);
  assertDirectRef(cwd, mainRef);
  // The owner must stop other Git operations before invoking this command.
  // Compare-and-swap protects branch tips and the verified main ref from changes.
  // The backup and deletion either both succeed or both fail.
  const existing = git(cwd, ['for-each-ref', '--format=%(refname)', backup])
    .split('\n')
    .includes(backup);
  transaction(cwd, [
    'verify ' + mainRef + ' ' + report.trackingMain,
    (existing ? 'verify ' : 'create ') + backup + ' ' + sha,
    'delete ' + branch + ' ' + sha,
  ]);
  return { name, sha, backup, action: 'archived' };
}

export function restoreBranch({ cwd = process.cwd(), name, sha }) {
  const { branch, backup } = refs(cwd, name, sha);
  assertUnregistered(cwd, name);
  assertDirectRef(cwd, branch);
  assertDirectRef(cwd, backup);
  // Never overwrite an existing branch; keep the backup for later recovery.
  transaction(cwd, ['verify ' + backup + ' ' + sha, 'create ' + branch + ' ' + sha]);
  return { name, sha, backup, action: 'restored' };
}
