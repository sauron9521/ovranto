import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectRepository } from './git-hygiene.mjs';
import { inspectWorktrees } from './git-worktree.mjs';
import { inspectSync } from './git-sync.mjs';
import { inspectMergePlan } from './git-merge-plan.mjs';

export const advisoryTargets = Object.freeze({ branches: 15, worktrees: 6, behind: 0 });

function inventoryKey(report) {
  return JSON.stringify({
    main: report.trackingMain,
    registryRevision: report.registryRevision,
    branches: report.branches.map(({ name, sha }) => [name, sha]),
    worktrees: report.worktrees,
  });
}

export function collectHealth({
  cwd = process.cwd(),
  github = false,
  repository = inspectRepository,
  worktree = inspectWorktrees,
  sync = inspectSync,
  merge = inspectMergePlan,
} = {}) {
  const issues = [];
  const add = (code, detail, command) => issues.push({ code, detail, command });
  const local = repository({ cwd, github: false });
  const trees = worktree(cwd);
  const primary = trees.find((tree) => tree.status === 'primary');
  if (!primary) throw new Error('Primary worktree could not be identified');
  const primarySync = sync(primary.path);
  const missing = trees.filter((tree) => tree.status === 'missing-review').length;
  const prunable = trees.filter((tree) => tree.prunable).length;
  const locked = trees.filter((tree) => tree.locked).length;
  const worktreeCounts = {};
  for (const tree of trees) worktreeCounts[tree.status] = (worktreeCounts[tree.status] ?? 0) + 1;

  if (local.branches.length > advisoryTargets.branches)
    add(
      'branch-target-exceeded',
      'Local branch count exceeds advisory target',
      'pnpm git:cleanup --github',
    );
  if (trees.length > advisoryTargets.worktrees)
    add(
      'worktree-target-exceeded',
      'Registered worktree count exceeds advisory target',
      'pnpm git:worktree',
    );
  if (prunable)
    add(
      'prunable-worktrees',
      'Review missing or stale worktree registrations individually',
      'pnpm git:worktree',
    );
  if (locked)
    add(
      'locked-worktrees',
      'Review locked worktrees; do not unlock automatically',
      'pnpm git:worktree',
    );
  if (primarySync.behind > advisoryTargets.behind)
    add('main-behind', 'Local main is behind cached origin/main', 'pnpm git:sync');
  if (primarySync.blockers.length)
    add('main-sync-blocked', primarySync.blockers.join(', '), 'pnpm git:sync');
  if (
    local.trackingMain !== primarySync.tracking ||
    local.ahead !== primarySync.ahead ||
    local.behind !== primarySync.behind ||
    JSON.stringify(
      local.worktrees.map(({ path, branch, head, prunable, locked }) => ({
        path,
        branch,
        head,
        prunable,
        locked,
      })),
    ) !==
      JSON.stringify(
        trees.map(({ path, branch, head, prunable, locked }) => ({
          path,
          branch,
          head,
          prunable,
          locked,
        })),
      )
  )
    add(
      'local-snapshot-changed',
      'Local evidence changed during collection; rerun',
      'pnpm git:health',
    );

  let live = { status: 'not-requested', cleanup: null, merge: null };
  if (github) {
    live = { status: 'verified', cleanup: null, merge: null };
    try {
      const remote = repository({ cwd, github: true });
      if (!remote.liveVerified || inventoryKey(remote) !== inventoryKey(local)) {
        live.status = 'incomplete';
        add(
          'cleanup-evidence-unverified',
          'Live cleanup evidence is stale, incomplete or local inventory changed',
          'pnpm git:cleanup --github',
        );
      } else {
        const candidates = remote.branches.filter((branch) =>
          ['candidate-ancestor', 'candidate-merged-pr'].includes(branch.status),
        );
        live.cleanup = {
          remoteBranches: remote.remoteBranches,
          counts: remote.counts,
          candidates,
          warnings: remote.warnings,
        };
        if (candidates.length)
          add(
            'branch-cleanup-review',
            'Verified candidate branches require explicit review',
            'pnpm git:cleanup --github',
          );
      }
    } catch {
      live.status = 'incomplete';
      add(
        'cleanup-evidence-unavailable',
        'GitHub cleanup query failed; local diagnostics retained',
        'pnpm git:cleanup --github',
      );
    }
    try {
      const plan = merge({ cwd });
      if (plan.main !== local.trackingMain) {
        live.status = 'incomplete';
        live.cleanup = null;
        add(
          'live-main-mismatch',
          'Live main differs from local snapshot; do not use cleanup candidates',
          'pnpm git:sync --check-base',
        );
      } else {
        live.merge = plan;
        if (plan.policy.blockers.length)
          add(
            'merge-policy-review',
            'Live merge policy differs from expected contract',
            'pnpm git:merge-plan',
          );
        if (plan.mainRuns.some((run) => run.status !== 'green'))
          add(
            'main-ci-not-green',
            'Current main push evidence is not green',
            'pnpm git:merge-plan',
          );
        if (plan.pullRequests.some((pr) => pr.status === 'blocked'))
          add(
            'pr-review-blockers',
            'One or more PRs have merge review blockers',
            'pnpm git:merge-plan',
          );
      }
    } catch {
      live.status = 'incomplete';
      live.cleanup = null;
      add(
        'merge-evidence-unavailable',
        'GitHub merge query failed; no complete live review',
        'pnpm git:merge-plan',
      );
    }
  }

  // A final local inventory catches concurrent branch, main and worktree
  // changes during the slower remote queries. It is not an exclusive lock.
  try {
    if (
      inventoryKey(repository({ cwd, github: false })) !== inventoryKey(local) &&
      !issues.some((issue) => issue.code === 'local-snapshot-changed')
    )
      add(
        'local-snapshot-changed',
        'Local evidence changed during collection; rerun',
        'pnpm git:health',
      );
  } catch {
    add('local-recheck-unavailable', 'Could not recheck local inventory; rerun', 'pnpm git:health');
  }
  const inconsistent = issues.some((issue) =>
    ['local-snapshot-changed', 'local-recheck-unavailable'].includes(issue.code),
  );
  if (github && inconsistent) {
    live.status = 'incomplete';
    live.cleanup = null;
    live.merge = null;
  }
  // Only expose candidates as review suggestions when the complete snapshot
  // retained their evidence. Never print mutation commands.
  if (!live.cleanup) {
    const index = issues.findIndex((issue) => issue.code === 'branch-cleanup-review');
    if (index >= 0) issues.splice(index, 1);
  }

  return {
    schemaVersion: 1,
    action: 'health-report',
    collectedAt: new Date().toISOString(),
    scope: github ? 'local-and-github' : 'local-only',
    status:
      live.status === 'incomplete' || inconsistent
        ? 'incomplete'
        : issues.length
          ? 'review'
          : 'clear',
    targets: advisoryTargets,
    local: {
      branches: local.branches.length,
      trackingRefs: local.trackingRefs,
      worktrees: trees.length,
      missing,
      prunable,
      locked,
      worktreeCounts,
      main: primarySync,
    },
    live,
    issues,
  };
}

export function parseHealthArgs(args) {
  if (
    args.some((arg) => !['--github', '--check'].includes(arg)) ||
    new Set(args).size !== args.length
  )
    throw new Error('Usage: git:health [--github] [--check]; JSON read-only');
  return { github: args.includes('--github'), check: args.includes('--check') };
}

export function reportExitCode(report, check = false) {
  if (report.status === 'incomplete') return 1;
  return check && report.status === 'review' ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseHealthArgs(process.argv.slice(2));
    const report = collectHealth(options);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = reportExitCode(report, options.check);
  } catch (error) {
    console.error('Git health failed:', error.message);
    process.exitCode = 1;
  }
}
