import { accessSync, constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertTaskDiffScope } from './agent-git-guard.mjs';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { withRepositoryLock } from './agent-lock.mjs';
import { readRegistry, registerTask, updateTask } from './agent-registry.mjs';
import { githubRepository, parseWorktrees } from './git-hygiene.mjs';
import { inspectSync, verifyBase } from './git-sync.mjs';

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const identifier = /^[a-z0-9][a-z0-9-]{0,79}$/;
const branchPattern =
  /^(?:feat|fix|refactor|infra|ci|docs|test|chore)\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;
const terminal = new Set(['finished', 'cancelled']);
const fields = 'number,state,headRefName,headRefOid,headRepository,baseRefName,isDraft,url';
function fail(message) {
  throw new Error('Stack child: ' + message);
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
function overlaps(a, b) {
  const norm = (p) => p.normalize('NFC').toLowerCase();
  a = norm(a);
  b = norm(b);
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

export function parseChildArgs(argv) {
  const [action, ...flags] = argv;
  const common = [
    '--parent',
    '--owner',
    '--id',
    '--parent-head',
    '--apply',
    '--reviewed',
    '--revision',
  ];
  const allowed = {
    reserve: [...common, '--branch', '--path', '--title'],
    start: common,
    publish: [...common, '--head', '--title', '--body-file'],
  }[action];
  if (!allowed) fail('expected reserve, start or publish');
  const values = new Map();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (!allowed.includes(flag) || values.has(flag)) fail('unknown or duplicate flag ' + flag);
    if (flag === '--apply' || flag === '--reviewed') values.set(flag, true);
    else {
      const value = flags[++i];
      if (!value || value.startsWith('--')) fail('missing value for ' + flag);
      values.set(flag, value);
    }
  }
  const args = { action };
  for (const [flag, key] of Object.entries({
    '--parent': 'parentId',
    '--owner': 'owner',
    '--id': 'id',
    '--parent-head': 'parentHead',
    '--branch': 'branch',
    '--path': 'path',
    '--title': 'title',
    '--head': 'head',
    '--body-file': 'bodyFile',
    '--revision': 'revision',
    '--apply': 'apply',
    '--reviewed': 'reviewed',
  }))
    if (values.has(flag)) args[key] = values.get(flag);
  validateArgs(args);
  return args;
}
function validateArgs(args) {
  if (
    !['reserve', 'start', 'publish'].includes(args.action) ||
    ![args.parentId, args.owner, args.id].every((x) => identifier.test(x ?? '')) ||
    args.parentId === args.id ||
    !oid.test(args.parentHead ?? '')
  )
    fail('explicit parent, owner, distinct child ID and exact parent head required');
  if (
    args.apply
      ? !args.reviewed || !oid.test(args.revision ?? '')
      : args.reviewed || args.revision !== undefined
  )
    fail('apply requires --reviewed and exact --revision');
  if (
    args.action === 'reserve' &&
    (!branchPattern.test(args.branch ?? '') ||
      args.branch.length > 200 ||
      !isAbsolute(args.path ?? '') ||
      resolve(args.path) !== args.path ||
      !args.title?.trim() ||
      args.title.length > 200 ||
      /[\x00-\x1f\x7f]/.test(args.title))
  )
    fail('canonical absolute path, task branch and bounded title required');
  if (
    args.action === 'publish' &&
    (!oid.test(args.head ?? '') || !args.title?.trim() || !args.bodyFile)
  )
    fail('exact child head, title and body file required');
}

// Deliberately opt-in, one child per root. Existing v1 readers see both
// ordinary claims, so overlapping scopes and pending dependencies keep
// their normal mutation guards closed. No global migration or unlock.
export function runStackChild(args, { cwd = process.cwd(), github, getRepository } = {}) {
  validateArgs(args);
  return withRepositoryLock({ cwd, mode: args.apply ? 'exclusive' : 'shared' }, ({ run }) => {
    const command = (at, bin, argv) => {
      const result = run(bin, argv, {
        cwd: at,
        env: {
          ...process.env,
          LC_ALL: 'C',
          GIT_OPTIONAL_LOCKS: '0',
          GH_PROMPT_DISABLED: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
      });
      if (result.error || result.status !== 0)
        fail(bin + ' ' + argv[0] + ' failed: ' + (result.error?.message ?? result.stderr.trim()));
      return result.stdout.trimEnd();
    };
    const git = (at, argv) => command(at, 'git', argv);
    const gh = (argv) => (github ? github(cwd, argv) : command(cwd, 'gh', argv));
    const snapshot = readRegistry({ cwd });
    if (snapshot.revision === null || (args.apply && snapshot.revision !== args.revision))
      fail('registry absent or revision changed; review again');
    const active = snapshot.state.tasks.filter((t) => !terminal.has(t.status));
    const root = active.find((t) => t.id === args.parentId);
    if (
      !root ||
      root.owner !== args.owner ||
      root.status !== 'pr-open' ||
      root.headSha !== args.parentHead ||
      !root.prNumber
    )
      fail('exact owned open root claim required');
    if (
      root.dependencies.some(
        (id) => snapshot.state.tasks.find((t) => t.id === id)?.status !== 'finished',
      )
    )
      fail('root dependencies must be finished');
    let child = active.find((t) => t.id === args.id);
    if (args.action === 'reserve') {
      if (snapshot.state.tasks.some((t) => t.id === args.id)) fail('child ID already used');
      child = {
        id: args.id,
        owner: args.owner,
        title: args.title,
        scopes: [...root.scopes],
        branch: args.branch,
        worktree: args.path,
        baseSha: root.headSha,
        issueNumber: null,
        dependencies: [root.id],
        prNumber: null,
        headSha: null,
        status: 'planned',
      };
    } else if (
      !child ||
      child.owner !== root.owner ||
      child.baseSha !== root.headSha ||
      child.dependencies.length !== 1 ||
      child.dependencies[0] !== root.id ||
      child.issueNumber !== null ||
      JSON.stringify(child.scopes) !== JSON.stringify(root.scopes)
    ) {
      fail('exact inherited child claim required');
    }
    if (
      active.some(
        (t) =>
          t.id !== child.id &&
          t.id !== root.id &&
          (t.dependencies.includes(root.id) || t.dependencies.includes(child.id)),
      )
    )
      fail('only one child per root; other dependent task exists');
    // Only the explicitly paired claims may overlap; all other conflicts
    // (including branch/path/PR collisions) remain hard failures.
    const checkConflicts = () => {
      for (const [task, peer] of [
        [root, child],
        [child, root],
      ]) {
        const report = inspectTaskConflicts({ cwd, proposal: task });
        if (
          report.revision !== snapshot.revision ||
          report.conflicts.some(
            (c) =>
              c.taskId !== peer.id ||
              !['scope-overlap', 'shared-resource', 'dependency-pending'].includes(c.code),
          )
        )
          fail('registered conflict outside exact stack pair');
      }
    };
    checkConflicts();
    const repo = getRepository
      ? getRepository(cwd)
      : (() => {
          const fetch = git(cwd, ['remote', 'get-url', '--all', 'origin']).split('\n');
          const push = git(cwd, ['remote', 'get-url', '--push', '--all', 'origin']).split('\n');
          if (fetch.length !== 1 || push.length !== 1) fail('ambiguous origin');
          const name = githubRepository(fetch[0]);
          if (githubRepository(push[0]).toLowerCase() !== name.toLowerCase())
            fail('origin repositories differ');
          return name;
        })();
    const main = verifyBase(cwd).live;
    const tip = (branch) => {
      const result = git(cwd, ['ls-remote', '--heads', 'origin', 'refs/heads/' + branch]);
      if (!result) return null;
      const [sha, ref, ...rest] = result.split('\t');
      if (!oid.test(sha) || ref !== 'refs/heads/' + branch || rest.length)
        fail('invalid remote tip');
      return sha;
    };
    const exactPr = (pr, task, base, head) =>
      pr?.state === 'OPEN' &&
      pr.isDraft === true &&
      pr.headRepository?.nameWithOwner?.toLowerCase() === repo.toLowerCase() &&
      pr.baseRefName === base &&
      pr.headRefName === task.branch &&
      pr.headRefOid === head &&
      Number.isSafeInteger(pr.number) &&
      pr.number > 0;
    const inventory = () => parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain', '-z']));
    function checkout(task, expected) {
      const rows = inventory();
      const matches = rows.filter((r) => r.path === task.worktree && r.branch === task.branch);
      if (
        matches.length !== 1 ||
        matches[0].locked ||
        matches[0].prunable ||
        rows[0]?.path === task.worktree ||
        matches[0].head !== expected ||
        realpathSync(task.worktree) !== task.worktree ||
        git(task.worktree, ['rev-parse', 'HEAD']) !== expected ||
        git(task.worktree, ['symbolic-ref', 'HEAD']) !== 'refs/heads/' + task.branch
      )
        fail('worktree does not match exact claimed checkout');
      const status = inspectSync(task.worktree);
      if (status.dirty || status.hidden || status.inProgress)
        fail('worktree is dirty or has hidden index or in-progress operation');
    }
    function rootEvidence() {
      const pr = JSON.parse(
        gh(['pr', 'view', String(root.prNumber), '--repo', repo, '--json', fields]),
      );
      if (
        pr.number !== root.prNumber ||
        !exactPr(pr, root, 'main', root.headSha) ||
        tip(root.branch) !== root.headSha
      )
        fail('root must be the exact open draft PR');
      checkout(root, root.headSha);
      git(cwd, ['merge-base', '--is-ancestor', root.baseSha, root.headSha]);
      const base = git(cwd, ['merge-base', main, root.headSha]);
      assertTaskDiffScope({ cwd, base, head: root.headSha, scopes: root.scopes });
    }
    function history() {
      const rows = JSON.parse(
        gh([
          'pr',
          'list',
          '--repo',
          repo,
          '--state',
          'all',
          '--head',
          child.branch,
          '--limit',
          '100',
          '--json',
          fields,
        ]),
      );
      if (!Array.isArray(rows) || rows.length > 1) fail('ambiguous child PR history');
      return rows;
    }
    function checkOpenInventory() {
      const rows = JSON.parse(
        gh(['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '200', '--json', fields]),
      );
      if (
        !Array.isArray(rows) ||
        rows.length >= 200 ||
        rows.some(
          (r) =>
            !Number.isSafeInteger(r?.number) ||
            typeof r.headRefName !== 'string' ||
            typeof r.baseRefName !== 'string',
        ) ||
        new Set(rows.map((r) => r.number)).size !== rows.length
      )
        fail('incomplete open PR inventory');
      if (!rows.some((r) => r.number === root.prNumber && exactPr(r, root, 'main', root.headSha)))
        fail('root PR inventory changed');
      if (
        rows.some(
          (r) =>
            r.number !== root.prNumber &&
            (overlaps(r.headRefName, root.branch) ||
              overlaps(r.baseRefName, root.branch) ||
              overlaps(r.headRefName, child.branch) ||
              overlaps(r.baseRefName, child.branch)) &&
            !(args.action === 'publish' && exactPr(r, child, root.branch, args.head)),
        )
      )
        fail('unreviewed open PR shares a stack branch');
    }
    function absentDestination() {
      if (
        realpathSync(dirname(child.worktree)) !== dirname(child.worktree) ||
        exists(child.worktree) ||
        inventory().some(
          (r) => overlaps(r.path, child.worktree) || (r.branch && overlaps(r.branch, child.branch)),
        )
      )
        fail('child path or branch already exists or overlaps a worktree');
      const refs = git(cwd, [
        'for-each-ref',
        '--format=%(refname)',
        'refs/heads',
        'refs/remotes',
      ]).split('\n');
      if (
        refs.some((r) =>
          r.startsWith('refs/heads/')
            ? overlaps(r.slice(11), child.branch)
            : r.startsWith('refs/remotes/') &&
              overlaps(r.slice(13).split('/').slice(1).join('/'), child.branch),
        )
      )
        fail('local or tracking branch evidence exists');
    }
    function fresh() {
      if (readRegistry({ cwd }).revision !== snapshot.revision || verifyBase(cwd).live !== main)
        fail('registry or main changed; review again');
      rootEvidence();
      checkConflicts();
      checkOpenInventory();
    }
    rootEvidence();
    checkOpenInventory();
    const result = {
      revision: snapshot.revision,
      generation: snapshot.state.generation,
      rootId: root.id,
      rootPr: root.prNumber,
      rootHead: root.headSha,
      main,
      child,
    };
    const reply = (action, next, extra = {}) => ({
      ...result,
      ...extra,
      action,
      revision: next.revision,
      generation: next.state.generation,
      child: next.state.tasks.find((t) => t.id === child.id),
    });
    if (args.action === 'reserve' || args.action === 'start') {
      if (tip(child.branch) || history().length) fail('child has remote publication evidence');
      if (args.action === 'reserve') {
        if (!branchPattern.test(child.branch) || overlaps(root.branch, child.branch))
          fail('invalid or overlapping branch');
        absentDestination();
        git(cwd, ['merge-base', '--is-ancestor', main, root.headSha]);
        if (!args.apply) return { ...result, action: 'reserve-plan' };
        fresh();
        absentDestination();
        if (tip(child.branch) || history().length) fail('child publication changed');
        const { prNumber, headSha, status, ...record } = child;
        return reply(
          'reserved',
          registerTask({ cwd, expectedRevision: snapshot.revision, task: record }),
        );
      }
      if (child.status !== 'planned' || child.headSha !== null || child.prNumber !== null)
        fail('start requires planned child');
      const recover = exists(child.worktree);
      if (recover) checkout(child, child.baseSha);
      else absentDestination();
      if (!args.apply) return { ...result, action: 'start-plan', recover };
      fresh();
      if (tip(child.branch) || history().length) fail('child publication changed');
      if (recover) checkout(child, child.baseSha);
      else {
        absentDestination();
        git(cwd, ['worktree', 'add', '-b', child.branch, child.worktree, child.baseSha]);
        checkout(child, child.baseSha);
      }
      fresh();
      return reply(
        'started',
        updateTask({
          cwd,
          expectedRevision: snapshot.revision,
          id: child.id,
          owner: child.owner,
          changes: { status: 'active', headSha: child.baseSha },
        }),
      );
    }
    if (!['active', 'pr-open'].includes(child.status) || !child.headSha)
      fail('publish requires started child');
    const body = resolve(cwd, args.bodyFile);
    if (!lstatSync(body).isFile() || !readFileSync(body, 'utf8').trim())
      fail('nonempty PR body required');
    function checkChild() {
      checkout(child, args.head);
      git(cwd, ['merge-base', '--is-ancestor', child.headSha, args.head]);
      const commits = git(cwd, [
        'rev-list',
        '--max-count=201',
        '--reverse',
        child.baseSha + '..' + args.head,
      ])
        .split('\n')
        .filter(Boolean);
      if (!commits.length || commits.length > 200) fail('expected one to 200 child-only commits');
      let previous = child.baseSha;
      for (const sha of commits) {
        if (!oid.test(sha) || git(cwd, ['show', '-s', '--format=%P', sha]) !== previous)
          fail('child history must be linear from exact parent');
        assertTaskDiffScope({ cwd, base: previous, head: sha, scopes: child.scopes });
        previous = sha;
      }
      assertTaskDiffScope({ cwd, base: child.baseSha, head: args.head, scopes: child.scopes });
    }
    function publication() {
      const remote = tip(child.branch),
        rows = history(),
        pr = rows[0] ?? null;
      if (remote !== null && remote !== args.head)
        fail('child remote head differs; no update or rewrite');
      if (
        pr &&
        (!exactPr(pr, child, root.branch, args.head) ||
          remote !== args.head ||
          (child.prNumber !== null && pr.number !== child.prNumber))
      )
        fail('child PR history differs');
      if (child.prNumber !== null && !pr) fail('recorded child PR is missing');
      if (pr) {
        const exact = JSON.parse(
          gh(['pr', 'view', String(pr.number), '--repo', repo, '--json', fields]),
        );
        if (exact.number !== pr.number || !exactPr(exact, child, root.branch, args.head))
          fail('child PR evidence changed');
      }
      return { remote, pr };
    }
    if (child.status === 'pr-open' && child.headSha !== args.head)
      fail('child PR update is not supported');
    checkChild();
    let pub = publication();
    if (!args.apply)
      return { ...result, action: 'publish-plan', head: args.head, remote: pub.remote, pr: pub.pr };
    fresh();
    checkChild();
    pub = publication();
    if (!pub.remote) {
      const hook = git(child.worktree, [
        'rev-parse',
        '--path-format=absolute',
        '--git-path',
        'hooks/pre-push',
      ]);
      accessSync(hook, constants.X_OK);
      if (['0', '2'].includes(process.env.HUSKY)) fail('Husky must not be disabled or bypassed');
      git(child.worktree, [
        '-c',
        'push.followTags=false',
        'push',
        '--no-follow-tags',
        '--recurse-submodules=no',
        'origin',
        args.head + ':refs/heads/' + child.branch,
      ]);
    }
    fresh();
    checkChild();
    pub = publication();
    if (pub.remote !== args.head) fail('push not confirmed');
    if (!pub.pr) {
      gh([
        'pr',
        'create',
        '--repo',
        repo,
        '--draft',
        '--base',
        root.branch,
        '--head',
        child.branch,
        '--title',
        args.title,
        '--body-file',
        body,
      ]);
      pub = publication();
      if (!pub.pr) fail('draft PR creation not confirmed; reconcile before retry');
    }
    fresh();
    checkChild();
    const confirmed = publication();
    if (confirmed.pr?.number !== pub.pr.number) fail('child PR changed during publication');
    if (child.status === 'pr-open')
      return { ...result, action: 'already-published', pr: confirmed.pr };
    return reply(
      'published',
      updateTask({
        cwd,
        expectedRevision: snapshot.revision,
        id: child.id,
        owner: child.owner,
        changes: { status: 'pr-open', headSha: args.head, prNumber: confirmed.pr.number },
      }),
      { pr: confirmed.pr },
    );
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(runStackChild(parseChildArgs(process.argv.slice(2))), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
