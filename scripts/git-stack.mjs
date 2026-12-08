import { guardedExecFileSync as execFileSync, withGitGuard } from './agent-git-guard.mjs';
import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubRepository, parseWorktrees } from './git-hygiene.mjs';
import { verifyBase } from './git-sync.mjs';

const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const taskPattern =
  /^(feat|fix|refactor|infra|ci|docs|test|chore)\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;
const fields = 'number,url,state,headRefName,headRefOid,headRepository,baseRefName,mergeCommit';

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C', GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const git = (cwd, args) => run('git', args, cwd).trimEnd();
const gh = (cwd, args) => run('gh', args, cwd);

function repository(cwd) {
  const urls = git(cwd, ['remote', 'get-url', '--all', 'origin']).split('\n');
  if (urls.length !== 1) throw new Error('Expected exactly one origin fetch URL');
  return githubRepository(urls[0]);
}

function validateNumber(number) {
  if (!/^[1-9][0-9]*$/.test(String(number)) || !Number.isSafeInteger(Number(number)))
    throw new Error('Expected a positive PR number');
}

function validatePr(pr, number, repo) {
  if (
    pr.number !== Number(number) ||
    pr.headRepository?.nameWithOwner?.toLowerCase() !== repo.toLowerCase() ||
    !taskPattern.test(pr.headRefName ?? '') ||
    !oidPattern.test(pr.headRefOid ?? '')
  )
    throw new Error('Expected a same-repository task PR with an exact head');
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

function remoteTip(cwd, name) {
  const value = git(cwd, ['ls-remote', '--heads', 'origin', 'refs/heads/' + name]);
  if (!value) return null;
  const [sha, ref] = value.split('\t');
  if (!oidPattern.test(sha) || ref !== 'refs/heads/' + name)
    throw new Error('Unexpected remote ref');
  return sha;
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

export function inspectStack({
  cwd = process.cwd(),
  parent,
  child,
  github = gh,
  getRepository = repository,
}) {
  validateNumber(parent);
  validateNumber(child);
  if (Number(parent) === Number(child)) throw new Error('Parent and child must differ');
  const repo = getRepository(cwd);
  const read = (number) =>
    JSON.parse(github(cwd, ['pr', 'view', String(number), '--repo', repo, '--json', fields]));
  const p = read(parent);
  const c = read(child);
  validatePr(p, parent, repo);
  validatePr(c, child, repo);
  if (
    p.baseRefName !== 'main' ||
    !['OPEN', 'MERGED'].includes(p.state) ||
    c.state !== 'OPEN' ||
    p.headRefName === c.headRefName
  )
    throw new Error('Expected direct parent targeting main and open child');
  if (c.baseRefName !== p.headRefName && !(p.state === 'MERGED' && c.baseRefName === 'main'))
    throw new Error('Child does not target the parent or retargeted main');
  if (remoteTip(cwd, c.headRefName) !== c.headRefOid)
    throw new Error('Child remote tip differs from PR evidence');
  if (p.state === 'OPEN' && remoteTip(cwd, p.headRefName) !== p.headRefOid)
    throw new Error('Parent remote tip differs from PR evidence');
  const base = verifyBase(cwd).live;
  // Require local objects. Never fetch or rewrite implicitly in diagnostics.
  if (!ancestor(cwd, p.headRefOid, c.headRefOid))
    throw new Error('Child does not descend from exact parent head; manual review required');
  const commits = git(cwd, ['rev-list', '--reverse', p.headRefOid + '..' + c.headRefOid])
    .split('\n')
    .filter(Boolean);
  if (!commits.length || commits.some((oid) => !oidPattern.test(oid)))
    throw new Error('No valid child-only commits');
  let previous = p.headRefOid;
  for (const oid of commits) {
    const parents = git(cwd, ['show', '-s', '--format=%P', oid]);
    if (parents !== previous) throw new Error('Nonlinear child history requires manual review');
    previous = oid;
  }
  if (p.state === 'MERGED') {
    if (!oidPattern.test(p.mergeCommit?.oid ?? '') || !ancestor(cwd, p.mergeCommit.oid, base))
      throw new Error('Parent merge commit is not reachable from verified main');
    if (commits.some((oid) => ancestor(cwd, oid, base)))
      throw new Error('A child commit is already reachable from main; review manually');
  }
  return {
    action: 'stack-plan',
    parent: p.number,
    child: c.number,
    parentHead: p.headRefOid,
    childHead: c.headRefOid,
    childBranch: c.headRefName,
    base,
    commits,
    status: p.state === 'OPEN' ? 'waiting-for-parent' : 'ready-for-promotion',
  };
}

export function promoteStack(options) {
  const { cwd = process.cwd(), name, path, apply = false, exclusive = false } = options;
  if (!taskPattern.test(name ?? '') || !isAbsolute(path ?? ''))
    throw new Error('Expected a new task branch and absolute worktree path');
  const target = resolve(path);
  if (exists(target) || !lstatSync(dirname(target)).isDirectory())
    throw new Error('Destination must be absent with existing parent');
  const registered = parseWorktrees(run('git', ['worktree', 'list', '--porcelain', '-z'], cwd));
  if (
    registered.some((tree) => tree.path === target || tree.branch === name) ||
    git(cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads'])
      .split('\n')
      .includes('refs/heads/' + name) ||
    remoteTip(cwd, name)
  )
    throw new Error('Promotion branch or worktree already exists');
  const plan = inspectStack(options);
  if (plan.status !== 'ready-for-promotion')
    throw new Error('Parent must be merged before promotion');
  if (!apply) return { ...plan, action: 'promotion-plan', name, path: target };
  if (!exclusive) throw new Error('Apply requires exclusive access');
  if (
    options.expectedParent !== plan.parentHead ||
    options.expectedChild !== plan.childHead ||
    options.expectedBase !== plan.base
  )
    throw new Error('Apply requires exact reviewed parent, child and base SHAs');
  // Fail before allocating the new worktree when commit identity is missing.
  git(cwd, ['var', 'GIT_COMMITTER_IDENT']);
  git(cwd, ['worktree', 'add', '-b', name, target, plan.base]);
  try {
    // Retain the original child branch, even if replay fails. Never publish here.
    git(target, ['-c', 'rerere.enabled=false', 'cherry-pick', ...plan.commits]);
  } catch (error) {
    throw new Error(
      'Replay failed; review or abort cherry-pick in ' + target + '. Original child retained.',
      { cause: error },
    );
  }
  const head = git(target, ['rev-parse', 'HEAD']);
  return {
    ...plan,
    action: 'promoted-locally',
    name,
    path: target,
    head,
    next: 'review diff and run quality gates before publishing a replacement PR; retain original until reviewed',
  };
}

export function parseStackArgs(args) {
  const [action, ...flags] = args;
  const allowed =
    action === 'inspect'
      ? ['--parent', '--child']
      : action === 'promote'
        ? [
            '--parent',
            '--child',
            '--branch',
            '--path',
            '--apply',
            '--exclusive',
            '--parent-sha',
            '--child-sha',
            '--base-sha',
          ]
        : [];
  if (!allowed.length) throw new Error('Expected inspect or promote');
  const values = new Map();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (!allowed.includes(flag) || values.has(flag))
      throw new Error('Unexpected or duplicate flag: ' + flag);
    if (['--apply', '--exclusive'].includes(flag)) values.set(flag, true);
    else {
      if (!flags[i + 1] || flags[i + 1].startsWith('--')) throw new Error('Missing flag value');
      values.set(flag, flags[++i]);
    }
  }
  const result = { action, parent: values.get('--parent'), child: values.get('--child') };
  validateNumber(result.parent);
  validateNumber(result.child);
  if (action === 'inspect') return result;
  return {
    ...result,
    name: values.get('--branch'),
    path: values.get('--path'),
    apply: values.has('--apply'),
    exclusive: values.has('--exclusive'),
    expectedParent: values.get('--parent-sha'),
    expectedChild: values.get('--child-sha'),
    expectedBase: values.get('--base-sha'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseStackArgs(process.argv.slice(2));
    console.log(
      JSON.stringify(
        options.action === 'inspect'
          ? inspectStack(options)
          : withGitGuard({ action: 'stack-promote' }, () => promoteStack(options)),
        null,
        2,
      ),
    );
  } catch (error) {
    console.error('Git stack failed:', error.message);
    process.exitCode = 1;
  }
}
