import { accessSync, constants, lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubRepository, parseWorktrees } from './git-hygiene.mjs';
import { verifyBase } from './git-sync.mjs';
import {
  assertTaskDiffScope,
  guardedExecFileSync as execFileSync,
  withGitGuard,
} from './agent-git-guard.mjs';

const taskPattern =
  /^(feat|fix|refactor|infra|ci|docs|test|chore)\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;
const prFields = 'number,url,state,headRefName,headRefOid,headRepository,baseRefName,mergeCommit';

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C', GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}
const git = (cwd, args) => run('git', args, cwd);
const gh = (cwd, args) => run('gh', args, cwd);

function validateName(name) {
  if (!taskPattern.test(name ?? ''))
    throw new Error('Expected a scoped task branch, e.g. feat/example');
}

function localBranches(cwd) {
  return git(cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads']).split('\n');
}

function trees(cwd) {
  return parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain', '-z']));
}

function remoteTip(cwd, name) {
  const output = git(cwd, ['ls-remote', '--heads', 'origin', 'refs/heads/' + name]);
  if (!output) return null;
  const [sha, ref] = output.split('\t');
  if (ref !== 'refs/heads/' + name || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))
    throw new Error('Unexpected remote branch response');
  return sha;
}

function repository(cwd) {
  const fetch = git(cwd, ['remote', 'get-url', '--all', 'origin']).split('\n');
  const push = git(cwd, ['remote', 'get-url', '--push', '--all', 'origin']).split('\n');
  if (fetch.length !== 1 || push.length !== 1)
    throw new Error('Multiple origin URLs are not supported');
  const repo = githubRepository(fetch[0]);
  if (githubRepository(push[0]).toLowerCase() !== repo.toLowerCase())
    throw new Error('Origin push and fetch repositories differ');
  return repo;
}

function ref(cwd, name) {
  return git(cwd, ['rev-parse', '--verify', name + '^{commit}']);
}

function ancestor(cwd, old, newer) {
  try {
    git(cwd, ['merge-base', '--is-ancestor', old, newer]);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function startTask({ cwd = process.cwd(), name, path, apply = false, expectedBase }) {
  validateName(name);
  if (!isAbsolute(path ?? '')) throw new Error('Worktree path must be absolute');
  const target = resolve(path);
  if (exists(target) || !lstatSync(dirname(target)).isDirectory())
    throw new Error('Destination must be absent with an existing parent');
  if (
    localBranches(cwd).includes('refs/heads/' + name) ||
    trees(cwd).some((tree) => tree.branch === name || tree.path === target) ||
    remoteTip(cwd, name)
  )
    throw new Error('Branch or worktree already exists');
  const base = verifyBase(cwd).live;
  if (expectedBase !== undefined && base !== expectedBase)
    throw new Error('Planned task base changed; reconcile registration');
  if (apply) git(cwd, ['worktree', 'add', '-b', name, target, base]);
  return { action: apply ? 'started' : 'start-plan', name, path: target, base };
}

function branchPrs(cwd, repo, name, github, state = 'open') {
  const rows = JSON.parse(
    github(cwd, [
      'pr',
      'list',
      '--repo',
      repo,
      '--state',
      state,
      '--head',
      name,
      '--limit',
      '100',
      '--json',
      prFields,
    ]),
  );
  if (!Array.isArray(rows) || rows.length >= 100) throw new Error('Incomplete PR inventory');
  return rows.filter((pr) => pr.headRefName === name);
}

function sameRepository(pr, repo) {
  return pr.headRepository?.nameWithOwner?.toLowerCase() === repo.toLowerCase();
}

function cleanTask(cwd) {
  const name = git(cwd, ['symbolic-ref', '--short', 'HEAD']);
  validateName(name);
  if (git(cwd, ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none']))
    throw new Error('Commit or preserve local changes before publishing');
  if (
    git(cwd, ['ls-files', '-v'])
      .split('\n')
      .some((entry) => /^[a-zS] /.test(entry))
  )
    throw new Error('Hidden index entries require review');
  for (const marker of [
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'rebase-merge',
    'rebase-apply',
    'sequencer',
    'BISECT_START',
    'index.lock',
  ]) {
    if (exists(git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', marker])))
      throw new Error('Git operation in progress: ' + marker);
  }
  return { name, sha: ref(cwd, 'HEAD') };
}

function requireHook(cwd) {
  const root = git(cwd, ['rev-parse', '--show-toplevel']);
  const hook = git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'hooks/pre-push']);
  // Git resolves core.hooksPath for --git-path; require the installed hook.
  accessSync(resolve(root, hook), constants.X_OK);
  if (process.env.HUSKY === '0' || process.env.HUSKY === '2')
    throw new Error('Husky must not be disabled or bypassed');
}

export function publishTask({
  cwd = process.cwd(),
  title,
  bodyFile,
  apply = false,
  github = gh,
  getRepository = repository,
  registeredTask,
  resumeExpectedHead,
}) {
  if (!title?.trim() || !bodyFile) throw new Error('A PR title and body file are required');
  const body = resolve(cwd, bodyFile);
  if (!lstatSync(body).isFile() || !readFileSync(body, 'utf8').trim())
    throw new Error('PR body must be a nonempty file');
  const { name, sha } = cleanTask(cwd);
  const repo = getRepository(cwd);
  const base = verifyBase(cwd).live;
  if (sha === base || !ancestor(cwd, base, sha))
    throw new Error('Task must contain commits on the verified current main');
  const resume = resumeExpectedHead !== undefined;
  if (resume) {
    if (
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(resumeExpectedHead) ||
      registeredTask?.status !== 'active' ||
      registeredTask.prNumber !== null ||
      registeredTask.headSha !== resumeExpectedHead ||
      registeredTask.branch !== name
    )
      throw new Error(
        'Resume requires an active claim without a PR and exact recorded previous head',
      );
    if (!ancestor(cwd, resumeExpectedHead, sha) || ancestor(cwd, resumeExpectedHead, base))
      throw new Error('Resume must preserve the previous unmerged head on verified current main');
  }
  if (registeredTask) {
    if (name !== registeredTask.branch || (!resume && sha !== registeredTask.headSha))
      throw new Error('Recorded task head changed');
    assertTaskDiffScope({ cwd, base, head: sha, scopes: registeredTask.scopes });
  }
  const remote = remoteTip(cwd, name);
  const existing = branchPrs(cwd, repo, name, github, resume ? 'all' : 'open');
  if (existing.length) {
    if (
      existing.length === 1 &&
      existing[0].state === 'OPEN' &&
      sameRepository(existing[0], repo) &&
      existing[0].baseRefName === 'main' &&
      existing[0].headRefOid === sha &&
      (!registeredTask?.prNumber || existing[0].number === registeredTask.prNumber) &&
      remote === sha
    )
      return { action: 'already-open', pr: existing[0] };
    throw new Error(
      'An open PR already uses this branch or prior PR history requires manual review',
    );
  }
  if (registeredTask?.prNumber)
    throw new Error('Recorded PR is not open; reconcile task before publication');
  if (resume ? !remote || ![resumeExpectedHead, sha].includes(remote) : remote && remote !== sha)
    throw new Error(
      'Remote branch has a different tip or is absent during resume; review manually',
    );
  if (!apply)
    return {
      action: resume ? 'resume-publication-plan' : 'publish-plan',
      name,
      sha,
      base,
      repo,
      remote,
      ...(resume ? { previousHead: resumeExpectedHead } : {}),
    };
  if (!remote || (resume && remote !== sha)) {
    if (
      resume &&
      (remoteTip(cwd, name) !== resumeExpectedHead ||
        branchPrs(cwd, repo, name, github, 'all').length ||
        verifyBase(cwd).live !== base ||
        cleanTask(cwd).sha !== sha)
    )
      throw new Error('Task, base or PR history changed before resume');
    requireHook(cwd);
    git(cwd, [
      '-c',
      'push.followTags=false',
      'push',
      '--no-follow-tags',
      '--recurse-submodules=no',
      'origin',
      (resume ? sha : 'refs/heads/' + name) + ':refs/heads/' + name,
    ]);
  }
  const fresh = cleanTask(cwd);
  if (
    fresh.name !== name ||
    fresh.sha !== sha ||
    remoteTip(cwd, name) !== sha ||
    verifyBase(cwd).live !== base
  )
    throw new Error('Task or base changed during publication; review remote branch before retry');
  if (resume && branchPrs(cwd, repo, name, github, 'all').length)
    throw new Error('PR history changed during resume; inspect before retry');
  const url = github(cwd, [
    'pr',
    'create',
    '--repo',
    repo,
    '--base',
    'main',
    '--head',
    name,
    '--title',
    title,
    '--body-file',
    body,
  ]);
  return { action: 'published', name, sha, url };
}

// Updating an already recorded PR is separate from first publication.
export function updatePublishedTask({
  cwd = process.cwd(),
  expectedHead,
  apply = false,
  github = gh,
  getRepository = repository,
  registeredTask,
}) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedHead ?? ''))
    throw new Error('Expected full previous PR head SHA');
  const { name, sha } = cleanTask(cwd);
  if (
    !registeredTask ||
    registeredTask.status !== 'pr-open' ||
    !registeredTask.prNumber ||
    registeredTask.branch !== name ||
    registeredTask.headSha !== expectedHead
  )
    throw new Error('Update requires a recorded open PR and exact previous head');
  const repo = getRepository(cwd);
  const base = verifyBase(cwd).live;
  if (sha === base || !ancestor(cwd, base, sha) || !ancestor(cwd, expectedHead, sha))
    throw new Error('Update must fast-forward the recorded head on verified current main');
  assertTaskDiffScope({ cwd, base, head: sha, scopes: registeredTask.scopes });

  function inspect() {
    const remote = remoteTip(cwd, name);
    const rows = branchPrs(cwd, repo, name, github);
    const pr = rows[0];
    if (
      rows.length !== 1 ||
      pr.state !== 'OPEN' ||
      pr.number !== registeredTask.prNumber ||
      !sameRepository(pr, repo) ||
      pr.baseRefName !== 'main' ||
      pr.headRefName !== name ||
      pr.headRefOid !== remote ||
      ![expectedHead, sha].includes(remote)
    )
      throw new Error('Open PR or remote head differs from reviewed update; reconcile manually');
    return { remote, pr };
  }
  const before = inspect();
  const result = {
    name,
    sha,
    base,
    previousHead: expectedHead,
    number: before.pr.number,
    url: before.pr.url,
    next: 'Record exact open PR head with agent:heartbeat',
  };
  if (before.remote === sha) return { action: 'already-updated', ...result };
  if (!apply) return { action: 'update-plan', ...result };
  requireHook(cwd);
  const fresh = cleanTask(cwd);
  if (
    fresh.name !== name ||
    fresh.sha !== sha ||
    verifyBase(cwd).live !== base ||
    inspect().remote !== expectedHead
  )
    throw new Error('Task, base or remote changed before update');
  // Push an immutable source SHA without force. Git itself rejects divergent
  // remote histories. This is not a distributed lock over GitHub.
  git(cwd, [
    '-c',
    'push.followTags=false',
    'push',
    '--no-follow-tags',
    '--recurse-submodules=no',
    'origin',
    sha + ':refs/heads/' + name,
  ]);
  if (remoteTip(cwd, name) !== sha || verifyBase(cwd).live !== base || ref(cwd, 'HEAD') !== sha)
    throw new Error('Update may have been pushed; reconcile exact remote and PR evidence');
  // GitHub may lag after push. Heartbeat is the independent confirmation.
  return { action: 'updated-remote', ...result };
}

export function finishTask({
  cwd = process.cwd(),
  number,
  github = gh,
  getRepository = repository,
}) {
  if (!/^[1-9][0-9]*$/.test(String(number))) throw new Error('Expected a positive PR number');
  const repo = getRepository(cwd);
  const base = verifyBase(cwd).live;
  const pr = JSON.parse(
    github(cwd, ['pr', 'view', String(number), '--repo', repo, '--json', prFields]),
  );
  if (
    pr.number !== Number(number) ||
    pr.state !== 'MERGED' ||
    pr.baseRefName !== 'main' ||
    !sameRepository(pr, repo) ||
    !pr.mergeCommit?.oid ||
    !ancestor(cwd, pr.mergeCommit.oid, base)
  )
    throw new Error('PR is not a verified same-repository merge into current main');
  validateName(pr.headRefName);
  const name = pr.headRefName;
  const local = localBranches(cwd).includes('refs/heads/' + name)
    ? ref(cwd, 'refs/heads/' + name)
    : null;
  const registered = trees(cwd).filter((tree) => tree.branch === name);
  const remote = remoteTip(cwd, name);
  const open = branchPrs(cwd, repo, name, github);
  const blockers = [];
  if (local && local !== pr.headRefOid) blockers.push('local-tip-differs');
  if (remote) blockers.push('remote-branch-present');
  if (open.length) blockers.push('open-pr-present');
  if (registered.length) blockers.push('registered-worktrees');
  return {
    action: 'finish-plan',
    repository: repo,
    main: base,
    mergeCommit: pr.mergeCommit.oid,
    number: pr.number,
    name,
    mergedHead: pr.headRefOid,
    local,
    remote,
    registered,
    blockers,
    next: blockers.length
      ? 'review blockers; use git:worktree for selected completed worktrees'
      : local
        ? 'review git:cleanup --github and use explicit single-branch apply'
        : 'no local branch to clean',
  };
}

export function parseTaskArgs(args) {
  const [action, ...flags] = args;
  const allowed = {
    start: ['--branch', '--path', '--apply'],
    pr: ['--title', '--body-file', '--apply', '--update', '--resume-published', '--expected-head'],
    finish: ['--number'],
  }[action];
  if (!allowed) throw new Error('Expected start, pr or finish');
  const values = new Map();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (!allowed.includes(flag) || values.has(flag))
      throw new Error('Unknown or duplicate flag: ' + flag);
    if (flag === '--apply' || flag === '--update' || flag === '--resume-published')
      values.set(flag, true);
    else {
      if (!flags[i + 1] || flags[i + 1].startsWith('--'))
        throw new Error('Missing value for ' + flag);
      values.set(flag, flags[++i]);
    }
  }
  const apply = values.has('--apply');
  if (action === 'start')
    return { action, name: values.get('--branch'), path: values.get('--path'), apply };
  if (action === 'pr') {
    if (values.has('--update')) {
      if (
        values.has('--resume-published') ||
        values.has('--title') ||
        values.has('--body-file') ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(values.get('--expected-head') ?? '')
      )
        throw new Error('Update requires --expected-head and no creation arguments');
      return { action: 'update-pr', expectedHead: values.get('--expected-head'), apply };
    }
    if (values.has('--resume-published')) {
      const resumeExpectedHead = values.get('--expected-head');
      if (
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(resumeExpectedHead ?? '') ||
        !values.get('--title')?.trim() ||
        !values.get('--body-file')
      )
        throw new Error('Resume requires --expected-head, --title and --body-file');
      return {
        action: 'resume-publication',
        resumeExpectedHead,
        title: values.get('--title'),
        bodyFile: values.get('--body-file'),
        apply,
      };
    }
    if (values.has('--expected-head'))
      throw new Error('--expected-head requires --update or --resume-published');
    return { action, title: values.get('--title'), bodyFile: values.get('--body-file'), apply };
  }
  return { action, number: values.get('--number') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseTaskArgs(process.argv.slice(2));
    console.log(
      JSON.stringify(
        args.action === 'start'
          ? withGitGuard({ action: 'start', name: args.name, path: args.path }, ({ task }) =>
              startTask({ ...args, expectedBase: task?.baseSha }),
            )
          : args.action === 'pr'
            ? withGitGuard({ action: 'publish' }, ({ task }) =>
                publishTask({ ...args, registeredTask: task }),
              )
            : args.action === 'resume-publication'
              ? withGitGuard(
                  { action: 'resume-publication', expectedHead: args.resumeExpectedHead },
                  ({ task }) => publishTask({ ...args, registeredTask: task }),
                )
              : args.action === 'update-pr'
                ? withGitGuard(
                    { action: 'update-pr', expectedHead: args.expectedHead },
                    ({ task }) => updatePublishedTask({ ...args, registeredTask: task }),
                  )
                : finishTask(args),
        null,
        2,
      ),
    );
  } catch (error) {
    console.error('Git task failed:', error.message);
    process.exitCode = 1;
  }
}
