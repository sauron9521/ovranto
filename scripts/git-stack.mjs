import {
  assertTaskDiffScope,
  guardedExecFileSync as execFileSync,
  withGitGuard,
} from './agent-git-guard.mjs';
import { withRepositoryLock } from './agent-lock.mjs';
import { readRegistry } from './agent-registry.mjs';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubRepository, parseWorktrees } from './git-hygiene.mjs';
import { inspectSync, verifyBase } from './git-sync.mjs';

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
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_OPTIONAL_LOCKS: '0',
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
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

// Advisory only: an existing stack is external evidence, not a new claim.
// Keep the old promotion guard and registry schema unchanged.
export function planConsolidation({
  cwd = process.cwd(),
  taskId,
  owner,
  prs,
  github = gh,
  getRepository = repository,
}) {
  if (!Array.isArray(prs) || prs.length < 2 || prs.length > 4)
    throw new Error('Expected an ordered chain of two to four PR numbers');
  for (const number of prs) validateNumber(number);
  const numbers = prs.map(Number);
  if (new Set(numbers).size !== numbers.length) throw new Error('PR numbers must be distinct');
  return withRepositoryLock({ cwd, mode: 'shared' }, () => {
    const snapshot = readRegistry({ cwd });
    const task = snapshot.state.tasks.find((entry) => entry.id === taskId);
    if (
      !task ||
      task.owner !== owner ||
      task.status !== 'pr-open' ||
      task.prNumber !== numbers[0] ||
      !task.headSha
    )
      throw new Error('Expected the exact registered open root PR and owner');
    const conflicts = inspectTaskConflicts({ cwd, proposal: task });
    if (conflicts.revision !== snapshot.revision || conflicts.status !== 'no-registered-conflict')
      throw new Error('Root claim has registered conflicts or changed revision');
    const repo = getRepository(cwd);
    // The production path checks the configured push repository too.
    if (getRepository === repository) {
      const pushes = git(cwd, ['remote', 'get-url', '--push', '--all', 'origin']).split('\n');
      if (pushes.length !== 1 || githubRepository(pushes[0]).toLowerCase() !== repo.toLowerCase())
        throw new Error('Origin push and fetch repositories differ');
    }
    const base = verifyBase(cwd).live;
    const read = (number) => {
      const pr = JSON.parse(
        github(cwd, ['pr', 'view', String(number), '--repo', repo, '--json', fields + ',isDraft']),
      );
      validatePr(pr, number, repo);
      if (pr.state !== 'OPEN' || remoteTip(cwd, pr.headRefName) !== pr.headRefOid)
        throw new Error('Stack PR is not open or exact remote tip differs');
      return pr;
    };
    const chain = numbers.map(read);
    const root = chain[0];
    if (
      root.baseRefName !== 'main' ||
      root.headRefName !== task.branch ||
      root.headRefOid !== task.headSha
    )
      throw new Error('Root PR differs from the registered task');
    const branches = new Set(chain.map((pr) => pr.headRefName.toLowerCase()));
    if (branches.size !== chain.length) throw new Error('Stack branches must be distinct');
    const liveTasks = snapshot.state.tasks.filter(
      (entry) => entry.id !== task.id && !['finished', 'cancelled'].includes(entry.status),
    );
    function verifyRootCheckout() {
      const inventory = parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain', '-z']));
      const rootTree = inventory.filter(
        (row) => row.branch === task.branch && row.path === task.worktree,
      );
      if (
        rootTree.length !== 1 ||
        rootTree[0].locked ||
        rootTree[0].prunable ||
        rootTree[0].head !== task.headSha ||
        inventory[0]?.path === task.worktree ||
        realpathSync(task.worktree) !== task.worktree ||
        git(task.worktree, ['symbolic-ref', 'HEAD']) !== 'refs/heads/' + task.branch ||
        git(task.worktree, ['rev-parse', 'HEAD']) !== task.headSha
      )
        throw new Error('Root worktree does not match the registered head');
      const state = inspectSync(task.worktree);
      if (state.dirty || state.hidden || state.inProgress)
        throw new Error('Root worktree must be clean without hidden index or Git operations');
    }
    function verifyOpenInventory() {
      const rows = JSON.parse(
        github(cwd, [
          'pr',
          'list',
          '--repo',
          repo,
          '--state',
          'open',
          '--limit',
          '200',
          '--json',
          'number,headRefName,baseRefName',
        ]),
      );
      if (
        !Array.isArray(rows) ||
        rows.length >= 200 ||
        rows.some(
          (row) =>
            !Number.isSafeInteger(row?.number) ||
            typeof row.headRefName !== 'string' ||
            typeof row.baseRefName !== 'string',
        ) ||
        new Set(rows.map((row) => row.number)).size !== rows.length
      )
        throw new Error('Incomplete open PR inventory');
      for (const pr of chain) {
        const row = rows.find((row) => row.number === pr.number);
        if (!row || row.headRefName !== pr.headRefName || row.baseRefName !== pr.baseRefName)
          throw new Error('Stack PR missing or changed in open inventory');
      }
      if (
        rows.some(
          (row) =>
            !numbers.includes(row.number) &&
            (branches.has(row.headRefName.toLowerCase()) ||
              branches.has(row.baseRefName.toLowerCase())),
        )
      )
        throw new Error('An unlisted PR shares a stack branch; review the complete chain');
    }
    verifyOpenInventory();
    verifyRootCheckout();
    if (!ancestor(cwd, task.baseSha, root.headRefOid))
      throw new Error('Root no longer descends from its registered base');
    const common = git(cwd, ['merge-base', base, root.headRefOid]);
    const rootPaths = assertTaskDiffScope({
      cwd,
      base: common,
      head: root.headRefOid,
      scopes: task.scopes,
    });
    const steps = [
      {
        number: root.number,
        branch: root.headRefName,
        head: root.headRefOid,
        base: root.baseRefName,
        paths: rootPaths,
      },
    ];
    for (let i = 1; i < chain.length; i++) {
      const parent = chain[i - 1],
        child = chain[i];
      if (child.baseRefName !== parent.headRefName || child.isDraft !== true)
        throw new Error('Child must be a draft targeting the preceding branch');
      if (
        liveTasks.some(
          (entry) =>
            entry.prNumber === child.number ||
            entry.branch.toLowerCase() === child.headRefName.toLowerCase(),
        )
      )
        throw new Error('Child has a separate active claim; do not absorb another task');
      if (!ancestor(cwd, parent.headRefOid, child.headRefOid))
        throw new Error('Child does not descend from exact preceding head');
      const commits = git(cwd, [
        'rev-list',
        '--max-count=201',
        '--reverse',
        parent.headRefOid + '..' + child.headRefOid,
      ])
        .split('\n')
        .filter(Boolean);
      if (!commits.length || commits.length > 200)
        throw new Error('Expected one to 200 child-only commits');
      let previous = parent.headRefOid;
      for (const commit of commits) {
        if (
          !oidPattern.test(commit) ||
          git(cwd, ['show', '-s', '--format=%P', commit]) !== previous
        )
          throw new Error('Nonlinear child history requires manual review');
        // Validate each child commit too: a later revert cannot hide an
        // intermediate edit outside the reserved scope.
        assertTaskDiffScope({ cwd, base: previous, head: commit, scopes: task.scopes });
        previous = commit;
      }
      const paths = assertTaskDiffScope({
        cwd,
        base: parent.headRefOid,
        head: child.headRefOid,
        scopes: task.scopes,
      });
      steps.push({
        number: child.number,
        branch: child.headRefName,
        head: child.headRefOid,
        base: child.baseRefName,
        commits,
        paths,
      });
    }
    const tip = chain.at(-1);
    const paths = assertTaskDiffScope({
      cwd,
      base: common,
      head: tip.headRefOid,
      scopes: task.scopes,
    });
    // Recheck the exact external evidence and base; no network snapshot is
    // atomic, so this is never permission to mutate or merge.
    for (const original of chain) {
      const fresh = read(original.number);
      if (
        fresh.headRefOid !== original.headRefOid ||
        fresh.headRefName !== original.headRefName ||
        fresh.baseRefName !== original.baseRefName ||
        fresh.isDraft !== original.isDraft
      )
        throw new Error('Stack PR evidence changed; review again');
    }
    verifyOpenInventory();
    verifyRootCheckout();
    if (verifyBase(cwd).live !== base || readRegistry({ cwd }).revision !== snapshot.revision)
      throw new Error('Main or registry changed during stack inspection');
    return {
      action: 'consolidation-plan',
      revision: snapshot.revision,
      generation: snapshot.state.generation,
      taskId,
      owner,
      rootPr: root.number,
      rootBranch: task.branch,
      worktree: task.worktree,
      rootHead: root.headRefOid,
      tipHead: tip.headRefOid,
      base,
      mergeBase: common,
      steps,
      paths,
      status: ancestor(cwd, base, tip.headRefOid) ? 'review-required' : 'main-integration-required',
      mutationAuthorized: false,
      next: 'Review external child ownership and other open PRs; no apply, publication or claim release is implemented',
    };
  });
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
    action === 'consolidation-plan'
      ? ['--task', '--owner', '--prs']
      : action === 'inspect'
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
  if (!allowed.length) throw new Error('Expected inspect, promote or consolidation-plan');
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
  if (action === 'consolidation-plan') {
    const taskId = values.get('--task'),
      owner = values.get('--owner');
    const prs = (values.get('--prs') ?? '').split(',');
    if (
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(taskId ?? '') ||
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(owner ?? '') ||
      prs.length < 2 ||
      prs.length > 4
    )
      throw new Error('Expected --task, --owner and two to four ordered --prs');
    for (const number of prs) validateNumber(number);
    if (new Set(prs.map(Number)).size !== prs.length)
      throw new Error('PR numbers must be distinct');
    return { action, taskId, owner, prs };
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
          : options.action === 'consolidation-plan'
            ? planConsolidation(options)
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
