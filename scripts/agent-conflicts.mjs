import { isAbsolute, normalize } from 'node:path';
import { isTaskScope, readRegistry } from './agent-registry.mjs';

const terminal = new Set(['finished', 'cancelled']);
const idPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const branchPattern =
  /^(?:feat|fix|refactor|infra|ci|docs|test|chore)\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;

function canonical(path) {
  // Conservative lexical comparison on case-insensitive workstations too.
  // This is not filesystem canonicalization or a symlink check.
  return path.normalize('NFC').toLowerCase();
}

function overlaps(a, b) {
  a = canonical(a);
  b = canonical(b);
  return a === '.' || b === '.' || a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

function intersects(path, anchors) {
  return anchors.some((anchor) => overlaps(path, anchor));
}

// Match a family of files without mistaking an unrelated sibling for its prefix.
// A declaration of the parent directory includes all matching children.
function family(path, parent, pattern) {
  path = canonical(path);
  if (overlaps(path, parent) && !path.startsWith(parent + '/')) return true;
  if (!path.startsWith(parent + '/')) return false;
  return pattern.test(path.slice(parent.length + 1));
}

const groups = [
  [
    'database-schema',
    (path) =>
      intersects(path, [
        'apps/api/prisma/schemas',
        'apps/api/prisma/migrations',
        'apps/api/prisma7.config.ts',
        'apps/api/src/infra/database/generated',
      ]),
  ],
  [
    'api-contract',
    (path) =>
      intersects(path, [
        'apps/api/openapi',
        'apps/api/src/infra/openapi',
        'apps/api/src/interfaces',
        'packages/api-client',
      ]) ||
      family(
        path,
        'apps/api/src/core',
        /^[^/]+(?:$|\/(?:public-api\.ts|dto(?:\/|$)|contracts?(?:\/|$)|types(?:\/|$)))/,
      ),
  ],
  [
    'workspace-dependencies',
    (path) =>
      intersects(path, [
        'package.json',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        '.npmrc',
        '.pnpmfile.cjs',
        'patches',
      ]) ||
      ['apps', 'packages', 'tooling'].some((parent) =>
        family(path, parent, /^[^/]+(?:$|\/package\.json(?:\/|$))/),
      ),
  ],
  [
    'ci-and-hooks',
    (path) =>
      intersects(path, [
        '.github/workflows',
        '.github/actions',
        '.husky',
        'turbo.json',
        'package.json',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        '.lintstagedrc.json',
      ]) || family(path, 'scripts', /^(?:ci-|pre-push|setup-workspace|require-release-ci)/),
  ],
  [
    'deployment',
    (path) =>
      intersects(path, ['infra', '.dockerignore']) ||
      family(path, 'apps', /^[^/]+(?:$|\/dockerfile(?:[./-]|$))/) ||
      family(path, 'scripts', /(?:deploy|staging|release|production)/) ||
      family(path, '.github/workflows', /(?:deploy|staging|release|production|publish)/),
  ],
  [
    'agent-coordination',
    (path) =>
      intersects(path, ['AGENTS.md', 'docs/development/git-workflow.md']) ||
      family(path, 'scripts', /^(?:agent-|git-)/),
  ],
];

export function classifyTaskScopes(scopes) {
  if (
    !Array.isArray(scopes) ||
    !scopes.length ||
    scopes.length > 100 ||
    !scopes.every(isTaskScope) ||
    new Set(scopes).size !== scopes.length
  )
    throw new Error('Agent conflicts: invalid scope declaration');
  return groups.filter(([, match]) => scopes.some(match)).map(([name]) => name);
}

function positiveOrNull(value) {
  return value === null || (Number.isSafeInteger(value) && value > 0);
}

function validId(value) {
  return typeof value === 'string' && idPattern.test(value);
}

function validateProposal(proposal) {
  if (
    !proposal ||
    typeof proposal !== 'object' ||
    Array.isArray(proposal) ||
    !validId(proposal.id) ||
    !validId(proposal.owner) ||
    typeof proposal.branch !== 'string' ||
    !branchPattern.test(proposal.branch) ||
    proposal.branch.length > 200 ||
    typeof proposal.worktree !== 'string' ||
    !isAbsolute(proposal.worktree) ||
    normalize(proposal.worktree) !== proposal.worktree ||
    /[\x00-\x1f\x7f]|[\\/]$/.test(proposal.worktree) ||
    proposal.worktree.length > 4096 ||
    !positiveOrNull(proposal.issueNumber) ||
    !positiveOrNull(proposal.prNumber) ||
    !Array.isArray(proposal.dependencies) ||
    proposal.dependencies.length > 100 ||
    !proposal.dependencies.every(validId) ||
    new Set(proposal.dependencies).size !== proposal.dependencies.length ||
    proposal.dependencies.includes(proposal.id)
  )
    throw new Error('Agent conflicts: invalid proposal');
  return classifyTaskScopes(proposal.scopes);
}

function dependencyCycle(proposal, byId) {
  // Iterative traversal: registry bounds allow chains longer than the JS stack.
  const visited = new Set();
  const pending = [...proposal.dependencies];
  while (pending.length) {
    const id = pending.pop();
    if (id === proposal.id) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    const task = byId.get(id);
    if (task && !terminal.has(task.status)) {
      for (const dependency of task.dependencies) pending.push(dependency);
    }
  }
  return false;
}

/**
 * Advisory snapshot against validated AGT02 records. No GitHub, filesystem
 * reservation or mutation. The caller must reuse the exact registry revision
 * for a subsequent CAS and still reconcile external evidence under AGT01.
 */
export function inspectTaskConflicts({ cwd = process.cwd(), proposal }) {
  const resources = validateProposal(proposal);
  const { revision, state } = readRegistry({ cwd });
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  const existing = byId.get(proposal.id);
  const conflicts = [];
  if (
    existing &&
    (terminal.has(existing.status) ||
      existing.owner !== proposal.owner ||
      existing.branch !== proposal.branch ||
      existing.worktree !== proposal.worktree ||
      existing.issueNumber !== proposal.issueNumber ||
      (existing.prNumber !== null && existing.prNumber !== proposal.prNumber))
  ) {
    conflicts.push({ code: 'task-identity-conflict', taskId: existing.id });
  }
  for (const task of state.tasks) {
    if (terminal.has(task.status) || task.id === proposal.id) continue;
    const taskId = task.id;
    if (canonical(task.branch) === canonical(proposal.branch))
      conflicts.push({ code: 'branch-overlap', taskId });
    const pathA = canonical(task.worktree.replaceAll('\\', '/'));
    const pathB = canonical(proposal.worktree.replaceAll('\\', '/'));
    if (overlaps(pathA, pathB)) conflicts.push({ code: 'worktree-overlap', taskId });
    if (proposal.prNumber !== null && proposal.prNumber === task.prNumber)
      conflicts.push({ code: 'pr-overlap', taskId });
    if (proposal.issueNumber !== null && proposal.issueNumber === task.issueNumber)
      conflicts.push({ code: 'issue-overlap', taskId });
    // One witness per task is enough; bounded report size even for broad scopes.
    let witness;
    for (const path of proposal.scopes) {
      const other = task.scopes.find((candidate) => overlaps(path, candidate));
      if (other !== undefined) {
        witness = { path, other };
        break;
      }
    }
    if (witness) conflicts.push({ code: 'scope-overlap', taskId, ...witness });
    const otherResources = classifyTaskScopes(task.scopes);
    for (const resource of resources) {
      if (otherResources.includes(resource))
        conflicts.push({ code: 'shared-resource', taskId, resource });
    }
  }
  for (const id of proposal.dependencies) {
    const task = byId.get(id);
    if (!task) conflicts.push({ code: 'dependency-missing', taskId: id });
    else if (task.status !== 'finished')
      conflicts.push({
        code: task.status === 'cancelled' ? 'dependency-cancelled' : 'dependency-pending',
        taskId: id,
      });
  }
  if (dependencyCycle(proposal, byId))
    conflicts.push({ code: 'dependency-cycle', taskId: proposal.id });
  return {
    revision,
    generation: state.generation,
    taskId: proposal.id,
    resources,
    status: conflicts.length ? 'blocked' : 'no-registered-conflict',
    conflicts,
  };
}
