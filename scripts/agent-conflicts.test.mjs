import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyTaskScopes, inspectTaskConflicts } from './agent-conflicts.mjs';
import { readRegistry, registerTask, updateTask, registryRef } from './agent-registry.mjs';

let dir, cwd, base;
const now = '2026-01-01T00:00:00.000Z';
function git(args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
function task(id = 'task-a', scopes = ['apps/trainer/src/features/editor'], extra = {}) {
  return {
    id,
    owner: 'agent-one',
    title: id,
    scopes,
    branch: 'feat/' + id,
    worktree: join(dir, id),
    baseSha: base,
    issueNumber: null,
    dependencies: [],
    ...extra,
  };
}
function add(value = task()) {
  return registerTask({ cwd, expectedRevision: readRegistry({ cwd }).revision, task: value, now });
}
function update(id, changes) {
  return updateTask({
    cwd,
    expectedRevision: readRegistry({ cwd }).revision,
    id,
    owner: 'agent-one',
    changes,
    now,
  });
}
function inspect(value = task('task-b', ['apps/admin/src/features/editor']), extra = {}) {
  return inspectTaskConflicts({ cwd, proposal: { ...value, prNumber: null, ...extra } });
}
function codes(result) {
  return result.conflicts.map((c) => c.code);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ovranto-agent-conflicts-'));
  cwd = join(dir, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', cwd]);
  git([
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'base',
  ]);
  base = git(['rev-parse', 'HEAD']);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('AGT03 task conflict inspection', () => {
  it('does not claim global safety from an empty registry and leaves it absent', () => {
    const before = git(['show-ref']);
    const result = inspect();
    expect(result).toMatchObject({
      revision: null,
      generation: 0,
      status: 'no-registered-conflict',
      conflicts: [],
    });
    expect(git(['show-ref'])).toBe(before);
  });
  it('allows independent narrow application paths with no shared groups', () => {
    add();
    expect(inspect().status).toBe('no-registered-conflict');
    expect(inspect(task('task-b', ['apps/trainer/src/features/editor-preview'])).status).toBe(
      'no-registered-conflict',
    );
  });
  it('detects identical paths and ancestor/descendant overlaps in either direction', () => {
    add();
    for (const scope of [
      'apps/trainer/src/features/editor',
      'apps/trainer/src',
      'apps/trainer/src/features/editor/ui.tsx',
      '.',
    ])
      expect(inspect(task('task-b', [scope])).conflicts).toContainEqual(
        expect.objectContaining({ code: 'scope-overlap', taskId: 'task-a', path: scope }),
      );
  });
  it('conservatively recognizes case and Unicode aliases', () => {
    add(task('task-a', ['docs/Café.md']));
    expect(codes(inspect(task('task-b', ['docs/CAFE\u0301.md'])))).toContain('scope-overlap');
  });
  it.each([
    [
      'database-schema',
      'apps/api/prisma/schemas/users.prisma',
      'apps/api/prisma/migrations/new/migration.sql',
    ],
    [
      'api-contract',
      'apps/api/src/core/accounts/public-api.ts',
      'packages/api-client/src/generated/schema.d.ts',
    ],
    [
      'api-contract',
      'apps/api/src/interfaces/trainer/programs.controller.ts',
      'apps/api/openapi/openapi.json',
    ],
    ['workspace-dependencies', 'apps/trainer/package.json', 'apps/admin/package.json'],
    ['ci-and-hooks', '.github/workflows/ci.yml', 'scripts/pre-push-checks.mjs'],
    ['deployment', 'infra/docker/compose.prod.yaml', 'apps/api/Dockerfile'],
    ['agent-coordination', 'AGENTS.md', 'scripts/git-task.mjs'],
  ])('coordinates %s even for nonoverlapping literal paths', (resource, a, b) => {
    add(task('task-a', [a]));
    expect(inspect(task('task-b', [b])).conflicts).toContainEqual({
      code: 'shared-resource',
      taskId: 'task-a',
      resource,
    });
  });
  it('expands broad scopes but not unrelated siblings or private service files', () => {
    expect(classifyTaskScopes(['apps/api/prisma'])).toContain('database-schema');
    expect(classifyTaskScopes(['apps/api/src/core/accounts'])).toContain('api-contract');
    expect(classifyTaskScopes(['apps/api/src/core/accounts/service.ts'])).not.toContain(
      'api-contract',
    );
    expect(classifyTaskScopes(['packages/api-client-extra/src'])).not.toContain('api-contract');
    expect(classifyTaskScopes(['scripts'])).toContain('ci-and-hooks');
    expect(classifyTaskScopes(['.'])).toHaveLength(6);
  });
  it('checks branch, nested worktree, Issue and PR identity independently of scope', () => {
    add(task('task-a', undefined, { issueNumber: 123 }));
    update('task-a', { status: 'active', headSha: base });
    update('task-a', { status: 'pr-open', prNumber: 456 });
    const result = inspect(
      task('task-b', ['apps/admin/src'], {
        branch: 'feat/task-a',
        worktree: join(dir, 'task-a', 'child'),
        issueNumber: 123,
      }),
      { prNumber: 456 },
    );
    expect(codes(result)).toEqual(
      expect.arrayContaining(['branch-overlap', 'worktree-overlap', 'issue-overlap', 'pr-overlap']),
    );
  });
  it('excludes only the same task identity, never another task of the same owner', () => {
    const original = task();
    add(original);
    expect(inspect(original).status).toBe('no-registered-conflict');
    expect(codes(inspect(original, { owner: 'different' }))).toContain('task-identity-conflict');
    expect(codes(inspect(original, { branch: 'feat/replacement' }))).toContain(
      'task-identity-conflict',
    );
    expect(codes(inspect(task('task-b')))).toContain('scope-overlap');
  });
  it('keeps planned and blocked tasks reserved without age-based expiry', () => {
    add();
    expect(codes(inspect(task('task-b')))).toContain('scope-overlap');
    update('task-a', { status: 'blocked' });
    expect(codes(inspect(task('task-b')))).toContain('scope-overlap');
  });
  it('ignores terminal scope ownership but rejects reuse of a terminal task ID', () => {
    add();
    update('task-a', { status: 'cancelled' });
    expect(inspect(task('task-b')).status).toBe('no-registered-conflict');
    expect(codes(inspect(task()))).toContain('task-identity-conflict');
  });
  it('requires declared dependencies to be recorded finished, not just absent from active tasks', () => {
    add(task('task-a', ['docs/a.md']));
    const proposal = task('task-b', ['docs/b.md'], { dependencies: ['task-a', 'missing'] });
    expect(codes(inspect(proposal))).toEqual(
      expect.arrayContaining(['dependency-pending', 'dependency-missing']),
    );
    update('task-a', { status: 'active', headSha: base });
    update('task-a', { status: 'pr-open', prNumber: 1 });
    update('task-a', { status: 'finished' });
    expect(inspect(proposal).conflicts).toEqual([
      { code: 'dependency-missing', taskId: 'missing' },
    ]);
    add(task('cancelled', ['docs/c.md']));
    update('cancelled', { status: 'cancelled' });
    expect(
      codes(inspect(task('task-c', ['docs/d.md'], { dependencies: ['cancelled'] }))),
    ).toContain('dependency-cancelled');
  });
  it('detects cycles introduced by a new or resumed proposal', () => {
    add(task('task-a', ['docs/a.md'], { dependencies: ['task-b'] }));
    add(task('task-b', ['docs/b.md'], { dependencies: ['task-c'] }));
    expect(codes(inspect(task('task-c', ['docs/c.md'], { dependencies: ['task-a'] })))).toContain(
      'dependency-cycle',
    );
  });
  it('fails closed for invalid proposals and corrupt registry data', () => {
    for (const proposal of [
      task('task-b', ['../escape']),
      task('task-b', ['apps/*']),
      task('task-b', ['docs/a.md'], { dependencies: ['task-b'] }),
      task('task-b', ['docs/a.md'], { branch: 'main' }),
    ])
      expect(() => inspect(proposal)).toThrow(/invalid/);
    const bad = git(['hash-object', '-w', '--stdin'], 'invalid JSON');
    git(['update-ref', registryRef, bad]);
    expect(() => inspect()).toThrow(/registry/);
    expect(git(['rev-parse', registryRef])).toBe(bad);
  });
  it('returns exact snapshot evidence without mutating registry, branches or checkout', () => {
    const registered = add();
    const linked = join(dir, 'linked');
    git(['worktree', 'add', '--detach', linked, base]);
    const refs = git(['show-ref']);
    const result = inspectTaskConflicts({
      cwd: linked,
      proposal: { ...task('task-b'), prNumber: null },
    });
    expect(result.revision).toBe(registered.revision);
    expect(result.generation).toBe(registered.state.generation);
    expect(result.status).toBe('blocked');
    expect(git(['show-ref'])).toBe(refs);
    expect(git(['status', '--porcelain'])).toBe('');
    expect(readRegistry({ cwd })).toEqual(registered);
  });
});
