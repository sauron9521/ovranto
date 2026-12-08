import { accessSync, constants, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertTaskDiffScope } from './agent-git-guard.mjs';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { withRepositoryLock } from './agent-lock.mjs';
import { consolidateStackTasks, readRegistry } from './agent-registry.mjs';
import { githubRepository, parseWorktrees } from './git-hygiene.mjs';
import { inspectSync, verifyBase } from './git-sync.mjs';

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const identifier = /^[a-z0-9][a-z0-9-]{0,79}$/;
const terminal = new Set(['finished', 'cancelled']);
const fields =
  'number,state,isDraft,headRefName,headRefOid,headRepository,baseRefName,mergeCommit,url';
function fail(message) {
  throw new Error('Stack consolidation: ' + message);
}
function overlaps(a, b) {
  a = a.normalize('NFC').toLowerCase();
  b = b.normalize('NFC').toLowerCase();
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}
function validateArgs(a) {
  if (
    !['prepare', 'publish', 'reconcile'].includes(a.action) ||
    ![a.rootId, a.childId, a.owner].every((x) => identifier.test(x ?? '')) ||
    a.rootId === a.childId ||
    ![a.rootHead, a.childHead, a.main].every((x) => oid.test(x ?? '')) ||
    (a.action === 'prepare' ? a.combinedHead !== undefined : !oid.test(a.combinedHead ?? ''))
  )
    fail(
      'explicit pair, owner, exact root/child/main heads and combined head for publication required',
    );
  if (a.apply ? !a.reviewed || !oid.test(a.revision ?? '') : a.reviewed || a.revision !== undefined)
    fail('apply requires --reviewed and exact --revision');
}
export function parseConsolidationArgs(argv) {
  const [action, ...flags] = argv;
  const names = {
    '--root': 'rootId',
    '--child': 'childId',
    '--owner': 'owner',
    '--root-head': 'rootHead',
    '--child-head': 'childHead',
    '--main': 'main',
    '--combined-head': 'combinedHead',
    '--revision': 'revision',
    '--apply': 'apply',
    '--reviewed': 'reviewed',
  };
  const args = { action };
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i],
      key = Object.hasOwn(names, flag) ? names[flag] : null;
    if (!key || Object.hasOwn(args, key)) fail('unknown or duplicate flag ' + flag);
    if (flag === '--apply' || flag === '--reviewed') args[key] = true;
    else {
      const value = flags[++i];
      if (!value || value.startsWith('--')) fail('missing value for ' + flag);
      args[key] = value;
    }
  }
  validateArgs(args);
  return args;
}

// No new registry format, no live activation, no owner merge. The only
// exception to ordinary conflict guards is the exact reviewed AGT12 pair.
export function runStackConsolidation(args, { cwd = process.cwd(), github, getRepository } = {}) {
  validateArgs(args);
  return withRepositoryLock({ cwd, mode: args.apply ? 'exclusive' : 'shared' }, ({ run }) => {
    const command = (at, bin, argv) => {
      const r = run(bin, argv, {
        cwd: at,
        env: {
          ...process.env,
          LC_ALL: 'C',
          GIT_OPTIONAL_LOCKS: '0',
          GH_PROMPT_DISABLED: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
      });
      if (r.error || r.status !== 0)
        fail(bin + ' ' + argv[0] + ' failed: ' + (r.error?.message ?? r.stderr.trim()));
      return r.stdout.trimEnd();
    };
    const git = (at, argv) => command(at, 'git', argv);
    const gh = (argv) => (github ? github(cwd, argv) : command(cwd, 'gh', argv));
    const snapshot = readRegistry({ cwd });
    if (snapshot.revision === null || (args.apply && snapshot.revision !== args.revision))
      fail('registry absent or revision changed; review again');
    const active = snapshot.state.tasks.filter((t) => !terminal.has(t.status));
    const root = active.find((t) => t.id === args.rootId),
      child = active.find((t) => t.id === args.childId);
    if (
      !root ||
      !child ||
      root.owner !== args.owner ||
      child.owner !== args.owner ||
      root.status !== 'pr-open' ||
      child.status !== 'pr-open' ||
      root.headSha !== args.rootHead ||
      child.headSha !== args.childHead ||
      child.baseSha !== root.headSha ||
      root.headSha === child.headSha ||
      !root.prNumber ||
      !child.prNumber ||
      root.prNumber === child.prNumber ||
      child.issueNumber !== null ||
      child.dependencies.length !== 1 ||
      child.dependencies[0] !== root.id ||
      JSON.stringify(root.scopes) !== JSON.stringify(child.scopes) ||
      overlaps(root.branch, child.branch) ||
      overlaps(root.worktree, child.worktree)
    )
      fail('exact registered published pair required');
    if (
      root.dependencies.some(
        (id) => snapshot.state.tasks.find((t) => t.id === id)?.status !== 'finished',
      ) ||
      active.some(
        (t) =>
          t.id !== root.id &&
          t.id !== child.id &&
          (t.dependencies.includes(root.id) || t.dependencies.includes(child.id)),
      )
    )
      fail('other stack dependency exists');
    function conflicts() {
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
    }
    conflicts();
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
    const live = verifyBase(cwd).live;
    const ancestor = (a, b) => {
      const r = run('git', ['merge-base', '--is-ancestor', a, b], { cwd });
      if (!r.error && r.status === 0) return true;
      if (!r.error && r.status === 1) return false;
      fail('cannot verify ancestry');
    };
    if (args.action === 'reconcile' ? !ancestor(args.main, live) : args.main !== live)
      fail('reviewed main no longer matches live main');
    const main = args.main;
    const parents = (head) => git(cwd, ['show', '-s', '--format=%P', head]);
    const paths = (a, b) =>
      git(cwd, [
        'diff',
        '--no-renames',
        '--no-ext-diff',
        '--ignore-submodules=none',
        '--name-only',
        '-z',
        a,
        b,
      ])
        .split('\0')
        .filter(Boolean);
    const common = git(cwd, ['merge-base', '--all', main, root.headSha]);
    if (
      !oid.test(common) ||
      !ancestor(root.baseSha, root.headSha) ||
      !ancestor(root.headSha, child.headSha)
    )
      fail('ambiguous merge base or invalid stack ancestry');
    const commits = git(cwd, [
      'rev-list',
      '--max-count=201',
      '--reverse',
      root.headSha + '..' + child.headSha,
    ])
      .split('\n')
      .filter(Boolean);
    if (!commits.length || commits.length > 200) fail('expected one to 200 child-only commits');
    let previous = root.headSha;
    for (const commit of commits) {
      if (!oid.test(commit) || parents(commit) !== previous) fail('child history must be linear');
      assertTaskDiffScope({ cwd, base: previous, head: commit, scopes: root.scopes });
      previous = commit;
    }
    assertTaskDiffScope({ cwd, base: common, head: root.headSha, scopes: root.scopes });
    assertTaskDiffScope({ cwd, base: common, head: child.headSha, scopes: root.scopes });
    const mainIncluded = ancestor(main, child.headSha);
    const stackPaths = paths(common, child.headSha),
      mainPaths = paths(common, main);
    if ([...stackPaths, ...mainPaths].some((p) => p.includes('\uFFFD')))
      fail('non-UTF8 path requires manual review');
    if (!mainIncluded && stackPaths.some((p) => mainPaths.some((q) => overlaps(p, q))))
      fail('overlapping main and stack changes require manual reconciliation');
    function candidate(head) {
      if (!ancestor(child.headSha, head) || !ancestor(main, head))
        fail('combined head must preserve child and reviewed main');
      if (mainIncluded) {
        if (head !== child.headSha) fail('expected exact fast-forward child head');
      } else if (
        parents(head) !== child.headSha + ' ' + main ||
        paths(child.headSha, head).some((p) => !mainPaths.includes(p)) ||
        paths(main, head).some((p) => !stackPaths.includes(p))
      )
        fail('combined tree or parent history differs from disjoint merge');
      assertTaskDiffScope({ cwd, base: main, head, scopes: root.scopes });
    }
    function checkout(task, allowed) {
      const rows = parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain', '-z']));
      const matches = rows.filter((r) => r.path === task.worktree && r.branch === task.branch);
      const head = git(task.worktree, ['rev-parse', 'HEAD']);
      if (
        matches.length !== 1 ||
        matches[0].locked ||
        matches[0].prunable ||
        rows[0]?.path === task.worktree ||
        matches[0].head !== head ||
        realpathSync(task.worktree) !== task.worktree ||
        git(task.worktree, ['symbolic-ref', 'HEAD']) !== 'refs/heads/' + task.branch ||
        !allowed(head)
      )
        fail('worktree does not match claimed exact checkout');
      const status = inspectSync(task.worktree);
      if (status.dirty || status.hidden || status.inProgress)
        fail('worktree dirty or Git operation in progress');
      return head;
    }
    const tip = (branch) => {
      const raw = git(cwd, ['ls-remote', '--heads', 'origin', 'refs/heads/' + branch]);
      if (!raw) return null;
      const [sha, ref, ...rest] = raw.split('\t');
      if (!oid.test(sha) || ref !== 'refs/heads/' + branch || rest.length)
        fail('invalid remote tip');
      return sha;
    };
    const readPr = (task) =>
      JSON.parse(gh(['pr', 'view', String(task.prNumber), '--repo', repo, '--json', fields]));
    const identity = (pr, task, base, head) =>
      pr?.number === task.prNumber &&
      pr.headRepository?.nameWithOwner?.toLowerCase() === repo.toLowerCase() &&
      pr.headRefName === task.branch &&
      pr.baseRefName === base &&
      pr.headRefOid === head;
    function checkInventory(r, c) {
      const rows = JSON.parse(
        gh(['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '200', '--json', fields]),
      );
      if (
        !Array.isArray(rows) ||
        rows.length >= 200 ||
        rows.some(
          (x) =>
            !Number.isSafeInteger(x?.number) ||
            typeof x.headRefName !== 'string' ||
            typeof x.baseRefName !== 'string',
        ) ||
        new Set(rows.map((x) => x.number)).size !== rows.length
      )
        fail('incomplete open PR inventory');
      for (const pr of [r, c]) {
        const matches = rows.filter((x) => x.number === pr.number);
        if (
          pr.state === 'OPEN'
            ? matches.length !== 1 ||
              matches[0].headRefOid !== pr.headRefOid ||
              matches[0].headRefName !== pr.headRefName ||
              matches[0].baseRefName !== pr.baseRefName ||
              matches[0].isDraft !== true ||
              matches[0].state !== 'OPEN' ||
              matches[0].headRepository?.nameWithOwner?.toLowerCase() !== repo.toLowerCase()
            : matches.length !== 0
        )
          fail('stack PR inventory changed');
      }
      if (
        rows.some(
          (x) =>
            ![root.prNumber, child.prNumber].includes(x.number) &&
            [root.branch, child.branch].some(
              (b) => overlaps(x.headRefName, b) || overlaps(x.baseRefName, b),
            ),
        )
      )
        fail('unreviewed open PR shares a stack branch');
    }
    function evidence() {
      if (readRegistry({ cwd }).revision !== snapshot.revision || verifyBase(cwd).live !== live)
        fail('registry or live main changed; review again');
      conflicts();
      checkout(child, (h) => h === child.headSha);
      const local = checkout(root, (h) => {
        if (args.action === 'prepare') {
          if ([root.headSha, child.headSha].includes(h)) return true;
          candidate(h);
          return true;
        }
        return h === args.combinedHead;
      });
      const remote = tip(root.branch),
        childRemote = tip(child.branch);
      const r = readPr(root),
        c = readPr(child);
      if (!identity(r, root, 'main', remote) || r.state !== 'OPEN' || r.isDraft !== true)
        fail('root PR must remain exact open draft');
      if (!identity(c, child, root.branch, child.headSha)) fail('child PR identity changed');
      if (args.action === 'prepare') {
        if (
          remote !== root.headSha ||
          c.state !== 'OPEN' ||
          c.isDraft !== true ||
          childRemote !== child.headSha
        )
          fail('prepare requires unchanged root and child draft PRs');
      } else {
        candidate(local);
        if (args.action === 'publish' && ![root.headSha, local].includes(remote))
          fail('root remote changed');
        if (args.action === 'reconcile' && remote !== local)
          fail('combined root has not been published');
        if (c.state === 'OPEN') {
          if (c.isDraft !== true || childRemote !== child.headSha)
            fail('child draft or remote changed');
        } else {
          if (
            remote !== local ||
            !['CLOSED', 'MERGED'].includes(c.state) ||
            (childRemote !== null && childRemote !== child.headSha) ||
            (c.state === 'MERGED' &&
              (!oid.test(c.mergeCommit?.oid ?? '') || !ancestor(c.mergeCommit.oid, local)))
          )
            fail('child terminal evidence does not match combined root');
        }
      }
      checkInventory(r, c);
      return { local, remote, childState: c.state };
    }
    let e = evidence();
    const result = {
      revision: snapshot.revision,
      generation: snapshot.state.generation,
      rootId: root.id,
      childId: child.id,
      rootPr: root.prNumber,
      childPr: child.prNumber,
      rootHead: root.headSha,
      childHead: child.headSha,
      main,
      live,
      stackPaths,
      mainPaths,
      local: e.local,
      remote: e.remote,
      childState: e.childState,
    };
    if (!args.apply) return { ...result, action: args.action + '-plan', mutationAuthorized: false };
    if (args.action === 'prepare') {
      e = evidence();
      if (e.local === root.headSha) {
        git(root.worktree, [
          '-c',
          'merge.autostash=false',
          '-c',
          'rerere.enabled=false',
          'merge',
          '--ff-only',
          '--no-overwrite-ignore',
          child.headSha,
        ]);
      }
      if (git(root.worktree, ['rev-parse', 'HEAD']) === child.headSha && !mainIncluded) {
        git(root.worktree, [
          '-c',
          'merge.autostash=false',
          '-c',
          'rerere.enabled=false',
          'merge',
          '--no-ff',
          '--no-edit',
          '--no-overwrite-ignore',
          main,
        ]);
      }
      e = evidence();
      candidate(e.local);
      return {
        ...result,
        action: 'prepared',
        combinedHead: e.local,
        next: 'Run local checks; review exact publish plan',
      };
    }
    if (args.action === 'publish') {
      if (e.remote !== e.local) {
        const hook = git(root.worktree, [
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'hooks/pre-push',
        ]);
        accessSync(hook, constants.X_OK);
        if (['0', '2'].includes(process.env.HUSKY)) fail('Husky must not be disabled or bypassed');
        e = evidence();
        if (e.remote !== root.headSha) fail('remote changed before push');
        git(root.worktree, [
          '-c',
          'push.followTags=false',
          'push',
          '--no-follow-tags',
          '--recurse-submodules=no',
          'origin',
          e.local + ':refs/heads/' + root.branch,
        ]);
      }
      e = evidence();
      if (e.remote !== args.combinedHead) fail('push not confirmed');
      return {
        ...result,
        action: 'published-combined',
        combinedHead: e.local,
        childState: e.childState,
        next: 'Review exact reconciliation plan; root remains draft and both claims retained',
      };
    }
    e = evidence();
    if (e.childState === 'OPEN') {
      gh([
        'pr',
        'close',
        String(child.prNumber),
        '--repo',
        repo,
        '--comment',
        'Superseded by root PR #' +
          root.prNumber +
          ' at ' +
          args.combinedHead +
          '. Child commits retained in root history; no branch deletion.',
      ]);
    }
    e = evidence();
    if (e.childState === 'OPEN') fail('child closure not confirmed; retain both claims');
    const next = consolidateStackTasks({
      cwd,
      expectedRevision: snapshot.revision,
      rootId: root.id,
      childId: child.id,
      owner: args.owner,
      rootHead: root.headSha,
      childHead: child.headSha,
      combinedHead: args.combinedHead,
    });
    return {
      ...result,
      action: 'reconciled',
      revision: next.revision,
      generation: next.state.generation,
      combinedHead: args.combinedHead,
      childState: e.childState,
      childStatus: 'cancelled',
      next:
        main === live
          ? 'Root remains draft; owner reviews exact-head CI before ready/merge'
          : 'Root remains draft; integrate current main through ordinary guarded workflow',
    };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(
      JSON.stringify(runStackConsolidation(parseConsolidationArgs(process.argv.slice(2))), null, 2),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
