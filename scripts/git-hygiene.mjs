import { guardedExecFileSync as execFileSync, withGitGuard } from './agent-git-guard.mjs';
import { readRegistry } from './agent-registry.mjs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { archiveBranch, parseMutationArgs, restoreBranch } from './git-branch-recovery.mjs';

const mainRef = 'refs/remotes/origin/main';
const prLimit = 2000;
const fields = 'number,state,headRefName,headRefOid,baseRefName,headRepository,mergeCommit';

export function parseWorktrees(output) {
  return output
    .split('\0\0')
    .filter(Boolean)
    .map((record) => {
      const entries = record.split('\0');
      const value = (key) =>
        entries.find((entry) => entry.startsWith(key + ' '))?.slice(key.length + 1);
      const flag = (key) => entries.some((entry) => entry === key || entry.startsWith(key + ' '));
      return {
        path: value('worktree'),
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        head: value('HEAD') ?? null,
        prunable: flag('prunable'),
        locked: flag('locked'),
      };
    });
}

export function githubRepository(url) {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      url,
    );
  if (!match) throw new Error('Expected a GitHub origin URL without embedded credentials');
  return match[1];
}

export function classifyBranch(branch, evidence) {
  const { name, sha } = branch;
  if (name === 'main') return { status: 'protected-main' };
  if (evidence.worktrees.some((tree) => tree.branch === name))
    return { status: 'registered-worktree' };
  if (!evidence.liveVerified) return { status: 'live-evidence-required' };
  if (evidence.open.some((pr) => pr.headRefName === name)) return { status: 'open-pr' };
  if (evidence.remote.has(name)) return { status: 'remote-branch' };
  if (evidence.ancestors.has(sha)) return { status: 'candidate-ancestor' };
  const pr = evidence.merged.find(
    (pr) =>
      pr.state === 'MERGED' &&
      pr.baseRefName === 'main' &&
      pr.headRepository?.nameWithOwner?.toLowerCase() === evidence.repository.toLowerCase() &&
      pr.headRefName === name &&
      pr.headRefOid === sha &&
      evidence.ancestors.has(pr.mergeCommit?.oid),
  );
  return pr ? { status: 'candidate-merged-pr', pr: pr.number } : { status: 'manual-review' };
}

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000,
    env: {
      ...process.env,
      LC_ALL: 'C',
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function inspectRepository({ cwd = process.cwd(), github = false } = {}) {
  const git = (...args) => run('git', args, cwd);
  const root = git('rev-parse', '--show-toplevel').trim();
  const branches = git(
    'for-each-ref',
    '--format=%(refname)%09%(objectname)%09%(upstream:track)',
    'refs/heads',
  )
    .trimEnd()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, sha, upstream = ''] = line.split('\t');
      return { name: ref.slice('refs/heads/'.length), sha, upstream };
    });
  const worktrees = parseWorktrees(git('worktree', 'list', '--porcelain', '-z'));
  const trackingMain = git('rev-parse', '--verify', mainRef).trim();
  const [ahead, behind] = git('rev-list', '--left-right', '--count', 'refs/heads/main...' + mainRef)
    .trim()
    .split(/\s+/)
    .map(Number);
  const ancestors = new Set(git('rev-list', mainRef).trim().split('\n'));
  const trackingRefs = git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin')
    .trim()
    .split('\n')
    .filter(Boolean).length;
  const dirty = git('status', '--porcelain=v1', '-z').length > 0;
  const evidence = {
    worktrees,
    ancestors,
    liveVerified: false,
    remote: new Map(),
    open: [],
    merged: [],
    repository: '',
  };
  const warnings = [];
  if (github) {
    evidence.repository = githubRepository(git('remote', 'get-url', 'origin').trim());
    for (const line of git('ls-remote', '--heads', 'origin').trim().split('\n').filter(Boolean)) {
      const [sha, ref] = line.split('\t');
      evidence.remote.set(ref.replace(/^refs\/heads\//, ''), sha);
    }
    const list = (state) =>
      JSON.parse(
        run(
          'gh',
          [
            'pr',
            'list',
            '--repo',
            evidence.repository,
            '--state',
            state,
            '--limit',
            String(prLimit),
            '--json',
            fields,
          ],
          cwd,
        ),
      );
    if (evidence.remote.get('main') !== trackingMain) {
      warnings.push(
        'origin/main differs from live main; fetch before requesting cleanup evidence.',
      );
    } else {
      evidence.open = list('open');
      if (evidence.open.length >= prLimit) {
        warnings.push('Open PR inventory reached its limit; no cleanup candidates are reported.');
      } else {
        evidence.merged = list('merged');
        if (evidence.merged.length >= prLimit)
          warnings.push('Merged PR history is bounded; unmatched branches require manual review.');
        evidence.liveVerified = true;
      }
    }
  } else {
    warnings.push('Local snapshot only; use --github for live PR and remote evidence.');
  }
  const registry = readRegistry({ cwd });
  const claimed = new Set(
    registry.state.tasks
      .filter((task) => !['finished', 'cancelled'].includes(task.status))
      .map((task) => task.branch),
  );
  const classified = branches.map((branch) => ({
    ...branch,
    ...(claimed.has(branch.name) && branch.name !== 'main'
      ? { status: 'registered-agent-task' }
      : classifyBranch(branch, evidence)),
  }));

  const counts = {};
  for (const branch of classified) counts[branch.status] = (counts[branch.status] ?? 0) + 1;
  return {
    root,
    registryRevision: registry.revision,
    trackingMain,
    ahead,
    behind,
    dirty,
    trackingRefs,
    liveVerified: evidence.liveVerified,
    remoteBranches: github ? evidence.remote.size : null,
    worktrees,
    branches: classified,
    counts,
    warnings,
  };
}

export function parseArgs(args) {
  const [command, ...flags] = args;
  if (
    !['doctor', 'status', 'cleanup'].includes(command) ||
    flags.some((flag) => !['--github', '--json'].includes(flag))
  ) {
    throw new Error(
      'Usage: git-hygiene.mjs doctor|status|cleanup [--github] [--json] (read-only by default)',
    );
  }
  return { command, github: flags.includes('--github'), json: flags.includes('--json') };
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === 'restore' || args.includes('--apply')) {
    const mutation = parseMutationArgs(args);
    const result = withGitGuard({ action: 'maintenance' }, () =>
      mutation.command === 'restore'
        ? restoreBranch(mutation)
        : archiveBranch({ ...mutation, inspect: inspectRepository }),
    );
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const options = parseArgs(args);
  const report = inspectRepository(options);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log('OVRANTO Git hygiene — read-only snapshot');
  console.log(
    'Branches: %d | tracking refs: %d | worktrees: %d (%d prunable)',
    report.branches.length,
    report.trackingRefs,
    report.worktrees.length,
    report.worktrees.filter((tree) => tree.prunable).length,
  );
  console.log(
    'Local main vs origin/main: %d ahead, %d behind | current checkout dirty: %s',
    report.ahead,
    report.behind,
    report.dirty,
  );
  console.table(report.counts);
  for (const warning of report.warnings) console.warn(warning);
  if (options.command === 'cleanup') {
    console.log('Review candidates only; no refs or files will be changed.');
    console.table(
      report.branches
        .filter((branch) => branch.status.startsWith('candidate-'))
        .map(({ name, sha, status, pr }) => ({ name, sha, status, pr })),
    );
  }
  if (options.command === 'status') {
    console.table(report.worktrees);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error('Git hygiene failed:', error.message);
    process.exitCode = 1;
  }
}
