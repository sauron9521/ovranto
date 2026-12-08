import { spawnSync } from 'node:child_process';
import { isAbsolute, normalize } from 'node:path';

export const registryRef = 'refs/ovranto/agents/registry-v1';
const states = new Set(['planned', 'active', 'blocked', 'pr-open', 'finished', 'cancelled']);
const terminal = new Set(['finished', 'cancelled']);
const transitions = {
  planned: ['planned', 'active', 'blocked', 'cancelled'],
  active: ['active', 'blocked', 'pr-open', 'finished', 'cancelled'],
  blocked: ['blocked', 'active', 'pr-open', 'finished', 'cancelled'],
  'pr-open': ['pr-open', 'active', 'blocked', 'finished', 'cancelled'],
};
const idPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const branchPattern =
  /^(?:feat|fix|refactor|infra|ci|docs|test|chore)\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;
const textPattern = /^[^\x00-\x1f\x7f]+$/;
const maxTasks = 10000;
const maxBytes = 8 * 1024 * 1024;

function fail(message) {
  throw new Error('Agent registry: ' + message);
}

function git(cwd, args, input, allowed = [0]) {
  const result = spawnSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: maxBytes * 2,
    timeout: 30000,
    env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.error || !allowed.includes(result.status))
    fail('Git ' + args[0] + ' failed: ' + (result.error?.message ?? result.stderr.trim()));
  return result;
}

function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}

function identifier(v) {
  return typeof v === 'string' && idPattern.test(v);
}

function oid(v, length) {
  return typeof v === 'string' && oidPattern.test(v) && v.length === length && !/^0+$/.test(v);
}

function stamp(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v))
    return false;
  const date = new Date(v);
  return Number.isFinite(date.getTime()) && date.toISOString() === v;
}

function numberOrNull(v) {
  return v === null || (Number.isSafeInteger(v) && v > 0);
}

function uniqueStrings(v, check, min = 0) {
  return (
    Array.isArray(v) &&
    v.length >= min &&
    v.length <= 100 &&
    v.every(check) &&
    new Set(v).size === v.length
  );
}

export function isTaskScope(v) {
  return (
    typeof v === 'string' &&
    v.length <= 500 &&
    textPattern.test(v) &&
    (v === '.' ||
      (!v.includes('\\') &&
        !/[*?\[\]{}:]/.test(v) &&
        v.split('/').every((part) => part && part !== '.' && part !== '..' && part !== '.git')))
  );
}

function worktree(v) {
  return (
    typeof v === 'string' &&
    v.length <= 4096 &&
    textPattern.test(v) &&
    isAbsolute(v) &&
    normalize(v) === v &&
    !/[\\/]$/.test(v)
  );
}

const fields = [
  'id',
  'owner',
  'title',
  'scopes',
  'branch',
  'worktree',
  'baseSha',
  'headSha',
  'issueNumber',
  'prNumber',
  'dependencies',
  'status',
  'createdAt',
  'updatedAt',
];

function validateTask(task, length) {
  if (
    !exactKeys(task, fields) ||
    !identifier(task.id) ||
    !identifier(task.owner) ||
    typeof task.title !== 'string' ||
    task.title.length > 200 ||
    !textPattern.test(task.title) ||
    !uniqueStrings(task.scopes, isTaskScope, 1) ||
    typeof task.branch !== 'string' ||
    !branchPattern.test(task.branch) ||
    task.branch.length > 200 ||
    !worktree(task.worktree) ||
    !oid(task.baseSha, length) ||
    !(task.headSha === null || oid(task.headSha, length)) ||
    !numberOrNull(task.issueNumber) ||
    !numberOrNull(task.prNumber) ||
    !uniqueStrings(task.dependencies, identifier) ||
    task.dependencies.includes(task.id) ||
    !states.has(task.status) ||
    !stamp(task.createdAt) ||
    !stamp(task.updatedAt) ||
    task.updatedAt < task.createdAt ||
    (['pr-open', 'finished'].includes(task.status) && (!task.prNumber || !task.headSha))
  )
    fail('invalid task record');
}

function validateState(state, length) {
  if (
    !exactKeys(state, ['schemaVersion', 'generation', 'tasks']) ||
    state.schemaVersion !== 1 ||
    !Number.isSafeInteger(state.generation) ||
    state.generation < 0 ||
    !Array.isArray(state.tasks) ||
    state.tasks.length > maxTasks ||
    state.generation < state.tasks.length
  )
    fail('unsupported or invalid registry state');
  const ids = new Set();
  const branches = new Set();
  const paths = new Set();
  const prs = new Set();
  for (const task of state.tasks) {
    validateTask(task, length);
    if (ids.has(task.id)) fail('duplicate task ID');
    ids.add(task.id);
    if (terminal.has(task.status)) continue;
    if (
      branches.has(task.branch) ||
      paths.has(task.worktree) ||
      (task.prNumber !== null && prs.has(task.prNumber))
    )
      fail('duplicate active ownership');
    branches.add(task.branch);
    paths.add(task.worktree);
    if (task.prNumber !== null) prs.add(task.prNumber);
  }
}

function hashLength(cwd) {
  const format = git(cwd, ['rev-parse', '--show-object-format']).stdout.trim();
  if (format === 'sha1') return 40;
  if (format === 'sha256') return 64;
  fail('unsupported Git object format');
}

function assertDirect(cwd) {
  const result = git(cwd, ['symbolic-ref', '-q', registryRef], undefined, [0, 1]);
  if (result.status === 0) fail('symbolic registry ref is not supported');
}

function read(cwd, length) {
  assertDirect(cwd);
  const result = git(cwd, ['rev-parse', '--verify', '--quiet', registryRef], undefined, [0, 1]);
  if (result.status === 1) {
    if (result.stderr.trim()) fail('cannot resolve registry ref');
    return { revision: null, state: { schemaVersion: 1, generation: 0, tasks: [] } };
  }
  const revision = result.stdout.trim();
  if (!oid(revision, length)) fail('invalid registry revision');
  if (git(cwd, ['cat-file', '-t', revision]).stdout.trim() !== 'blob')
    fail('registry ref must point to a JSON blob');
  const size = Number(git(cwd, ['cat-file', '-s', revision]).stdout.trim());
  if (!Number.isSafeInteger(size) || size < 1 || size > maxBytes)
    fail('registry size exceeds bounds');
  let state;
  try {
    state = JSON.parse(git(cwd, ['cat-file', 'blob', revision]).stdout);
  } catch {
    fail('unreadable registry JSON');
  }
  validateState(state, length);
  return { revision, state };
}

// All linked worktrees see the same private ref. No network or checkout writes.
export function readRegistry({ cwd = process.cwd() } = {}) {
  return read(cwd, hashLength(cwd));
}

function begin(cwd, expectedRevision) {
  const length = hashLength(cwd);
  if (expectedRevision !== null && !oid(expectedRevision, length))
    fail('explicit expected revision (or null for an absent registry) required');
  const current = read(cwd, length);
  if (current.revision !== expectedRevision) fail('registry changed; reread before retry');
  return { ...current, length };
}

function persist(cwd, current, tasks) {
  const state = { schemaVersion: 1, generation: current.state.generation + 1, tasks };
  validateState(state, current.length);
  const serialized = JSON.stringify(state) + '\n';
  if (Buffer.byteLength(serialized) > maxBytes) fail('registry size exceeds bounds');
  const revision = git(cwd, ['hash-object', '-w', '--stdin'], serialized).stdout.trim();
  if (!oid(revision, current.length)) fail('invalid written revision');
  assertDirect(cwd);
  // Git locks the single shared ref and compares its exact previous object ID.
  // A losing writer must reread and review; never retry a stale mutation silently.
  git(cwd, [
    'update-ref',
    '--no-deref',
    registryRef,
    revision,
    current.revision ?? '0'.repeat(current.length),
  ]);
  return { revision, state };
}

export function registerTask({
  cwd = process.cwd(),
  expectedRevision,
  task,
  now = new Date().toISOString(),
}) {
  const current = begin(cwd, expectedRevision);
  if (
    !exactKeys(task, [
      'id',
      'owner',
      'title',
      'scopes',
      'branch',
      'worktree',
      'baseSha',
      'issueNumber',
      'dependencies',
    ])
  )
    fail('invalid registration fields');
  if (current.state.tasks.some((entry) => entry.id === task.id)) fail('task ID already exists');
  const record = {
    ...task,
    headSha: null,
    prNumber: null,
    status: 'planned',
    createdAt: now,
    updatedAt: now,
  };
  validateTask(record, current.length);
  return persist(cwd, current, [...current.state.tasks, record]);
}

export function updateTask({
  cwd = process.cwd(),
  expectedRevision,
  id,
  owner,
  changes,
  now = new Date().toISOString(),
}) {
  const current = begin(cwd, expectedRevision);
  const entry = current.state.tasks.find((task) => task.id === id);
  if (!entry || entry.owner !== owner) fail('task ownership mismatch');
  if (terminal.has(entry.status)) fail('terminal task is immutable');
  if (
    !changes ||
    typeof changes !== 'object' ||
    Array.isArray(changes) ||
    Object.keys(changes).some(
      (key) => !['status', 'headSha', 'prNumber', 'scopes', 'dependencies'].includes(key),
    )
  )
    fail('invalid update fields');
  if (!stamp(now) || now < entry.updatedAt) fail('invalid or regressing timestamp');
  const next = { ...entry, ...changes, updatedAt: now };
  if (!transitions[entry.status].includes(next.status)) fail('invalid status transition');
  if (entry.prNumber !== null && next.prNumber !== entry.prNumber)
    fail('published PR identity cannot be replaced');
  validateTask(next, current.length);
  return persist(
    cwd,
    current,
    current.state.tasks.map((task) => (task.id === id ? next : task)),
  );
}

// Explicit reviewed ownership transfer; ordinary updates cannot change owner.
// The CLI verifies the checkout and external evidence before calling this
// storage primitive. Neither operation is an authentication boundary.
export function transferTask({
  cwd = process.cwd(),
  expectedRevision,
  id,
  owner,
  toOwner,
  expectedHead,
  now = new Date().toISOString(),
}) {
  const current = begin(cwd, expectedRevision);
  const entry = current.state.tasks.find((task) => task.id === id);
  if (!entry || entry.owner !== owner) fail('task ownership mismatch');
  if (
    !['active', 'blocked', 'pr-open'].includes(entry.status) ||
    !oid(expectedHead, current.length) ||
    entry.headSha !== expectedHead
  )
    fail('handoff requires a started task at its exact recorded head');
  if (!identifier(toOwner) || toOwner === owner) fail('invalid new owner');
  if (!stamp(now) || now < entry.updatedAt) fail('invalid or regressing timestamp');
  const next = { ...entry, owner: toOwner, updatedAt: now };
  validateTask(next, current.length);
  return persist(
    cwd,
    current,
    current.state.tasks.map((task) => (task.id === id ? next : task)),
  );
}

// Dedicated atomic retirement of a superseded child. "cancelled" retains
// the child and blocks dependencies on it; only the root represents delivery
// to main. External PR/checkout evidence is checked by the consolidation CLI.
export function consolidateStackTasks({
  cwd = process.cwd(),
  expectedRevision,
  rootId,
  childId,
  owner,
  rootHead,
  childHead,
  combinedHead,
  now = new Date().toISOString(),
}) {
  const current = begin(cwd, expectedRevision);
  const root = current.state.tasks.find((t) => t.id === rootId);
  const child = current.state.tasks.find((t) => t.id === childId);
  if (
    !root ||
    !child ||
    root === child ||
    root.owner !== owner ||
    child.owner !== owner ||
    root.status !== 'pr-open' ||
    child.status !== 'pr-open' ||
    !oid(rootHead, current.length) ||
    !oid(childHead, current.length) ||
    !oid(combinedHead, current.length) ||
    root.headSha !== rootHead ||
    child.headSha !== childHead ||
    child.baseSha !== rootHead ||
    childHead === rootHead ||
    child.issueNumber !== null ||
    child.dependencies.length !== 1 ||
    child.dependencies[0] !== rootId ||
    JSON.stringify(root.scopes) !== JSON.stringify(child.scopes)
  )
    fail('exact published stack pair required');
  if (
    root.dependencies.some(
      (id) => current.state.tasks.find((t) => t.id === id)?.status !== 'finished',
    ) ||
    current.state.tasks.some(
      (t) =>
        t.id !== childId &&
        t.id !== rootId &&
        !terminal.has(t.status) &&
        (t.dependencies.includes(rootId) || t.dependencies.includes(childId)),
    )
  )
    fail('additional stack dependency requires review');
  if (!stamp(now) || now < root.updatedAt || now < child.updatedAt)
    fail('invalid or regressing timestamp');
  git(cwd, ['merge-base', '--is-ancestor', rootHead, childHead]);
  git(cwd, ['merge-base', '--is-ancestor', childHead, combinedHead]);
  const nextRoot = { ...root, headSha: combinedHead, updatedAt: now };
  const nextChild = { ...child, status: 'cancelled', updatedAt: now };
  return persist(
    cwd,
    current,
    current.state.tasks.map((t) => (t.id === rootId ? nextRoot : t.id === childId ? nextChild : t)),
  );
}
