import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readRegistry,
  registerTask,
  registryRef,
  transferTask,
  updateTask,
} from './agent-registry.mjs';

const now = '2026-01-01T00:00:00.000Z';
const later = '2026-01-02T00:00:00.000Z';
let dir, cwd, head;
function git(args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
function task(id = 'agt02', extra = {}) {
  return {
    id,
    owner: 'agent-one',
    title: 'Test task',
    scopes: ['scripts/agent-registry.mjs'],
    branch: 'feat/' + id,
    worktree: join(dir, id),
    baseSha: head,
    issueNumber: null,
    dependencies: [],
    ...extra,
  };
}
function register(extra = {}) {
  return registerTask({ cwd, expectedRevision: null, task: task(), now, ...extra });
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ovranto-agent-registry-'));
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
  head = git(['rev-parse', 'HEAD']);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('shared agent task registry', () => {
  it('transfers only explicit started ownership with exact revision and head', () => {
    const initial = register();
    const args = {
      cwd,
      id: 'agt02',
      owner: 'agent-one',
      toOwner: 'agent-two',
      expectedHead: head,
      expectedRevision: initial.revision,
      now: later,
    };
    expect(() => transferTask(args)).toThrow(/started task/);
    const active = updateTask({
      cwd,
      id: 'agt02',
      owner: 'agent-one',
      expectedRevision: initial.revision,
      changes: { status: 'active', headSha: head },
      now: later,
    });
    expect(() => transferTask(args)).toThrow(/changed/);
    const reviewed = { ...args, expectedRevision: active.revision };
    expect(() => transferTask({ ...reviewed, owner: 'wrong' })).toThrow(/ownership/);
    expect(() => transferTask({ ...reviewed, expectedHead: 'a'.repeat(40) })).toThrow(
      /recorded head/,
    );
    expect(() => transferTask({ ...reviewed, toOwner: 'agent-one' })).toThrow(/new owner/);
    const next = transferTask(reviewed);
    expect(next.state.tasks[0]).toEqual({ ...active.state.tasks[0], owner: 'agent-two' });
    expect(next.state.generation).toBe(active.state.generation + 1);
    expect(() =>
      updateTask({
        cwd,
        expectedRevision: next.revision,
        id: 'agt02',
        owner: 'agent-one',
        changes: { status: 'blocked' },
        now: later,
      }),
    ).toThrow(/ownership/);
    expect(readRegistry({ cwd })).toEqual(next);
  });
  it('reads an absent registry without creating refs or modifying the checkout', () => {
    const refs = git(['show-ref']);
    expect(readRegistry({ cwd })).toEqual({
      revision: null,
      state: { schemaVersion: 1, generation: 0, tasks: [] },
    });
    expect(git(['show-ref'])).toBe(refs);
    expect(git(['status', '--porcelain'])).toBe('');
  });
  it('shares a single versioned state between linked worktrees', () => {
    const linked = join(dir, 'linked');
    git(['worktree', 'add', '--detach', linked, head]);
    const created = register();
    expect(readRegistry({ cwd: linked })).toEqual(created);
    const active = updateTask({
      cwd: linked,
      expectedRevision: created.revision,
      id: 'agt02',
      owner: 'agent-one',
      changes: { status: 'active', headSha: head },
      now: later,
    });
    expect(readRegistry({ cwd })).toEqual(active);
    expect(active.state.generation).toBe(2);
    expect(active.state.tasks[0].updatedAt).toBe(later);
    expect(git(['status', '--porcelain'])).toBe('');
    expect(git(['rev-parse', 'HEAD'])).toBe(head);
  });
  it('rejects stale revisions, duplicate IDs, branches and worktree paths', () => {
    const initial = register();
    expect(() => register({ task: task('other') })).toThrow(/changed/);
    for (const value of [
      task(),
      task('other', { branch: 'feat/agt02' }),
      task('other', { worktree: join(dir, 'agt02') }),
    ])
      expect(() => register({ expectedRevision: initial.revision, task: value })).toThrow(
        /duplicate|already exists/,
      );
    expect(readRegistry({ cwd })).toEqual(initial);
  });
  it('validates normalized paths, names, object IDs and strict schema', () => {
    for (const value of [
      task('other', { branch: 'main' }),
      task('other', { scopes: ['../escape'] }),
      task('other', { scopes: ['apps/*'] }),
      task('other', { worktree: 'relative/path' }),
      task('other', { baseSha: 'bad' }),
      task('other', { dependencies: ['other'] }),
      task('other', { secret: 'not a registry field' }),
    ])
      expect(() => register({ task: value })).toThrow(/invalid/);
    expect(() => register({ expectedRevision: undefined })).toThrow(/explicit expected revision/);
    expect(readRegistry({ cwd }).revision).toBeNull();
  });
  it('requires the owner, preserves immutable identity, and rejects invalid transitions', () => {
    const current = register();
    const update = (changes, overrides = {}) =>
      updateTask({
        cwd,
        expectedRevision: current.revision,
        id: 'agt02',
        owner: 'agent-one',
        changes,
        now: later,
        ...overrides,
      });
    expect(() => update({}, { owner: 'other' })).toThrow(/ownership/);
    expect(() => update({ branch: 'feat/new' })).toThrow(/fields/);
    expect(() => update({ status: 'finished', prNumber: 123, headSha: head })).toThrow(
      /transition/,
    );
    expect(() => update({ status: 'active' }, { now: '2025-01-01T00:00:00.000Z' })).toThrow(
      /timestamp/,
    );
    expect(readRegistry({ cwd })).toEqual(current);
  });
  it('retains finished records, rejects terminal edits and allows a new ID to claim released resources', () => {
    let current = register();
    const update = (changes) => {
      current = updateTask({
        cwd,
        expectedRevision: current.revision,
        id: 'agt02',
        owner: 'agent-one',
        changes,
        now: later,
      });
    };
    update({ status: 'active', headSha: head });
    update({ status: 'pr-open', prNumber: 123 });
    expect(() => update({ prNumber: 124 })).toThrow(/cannot be replaced/);
    update({ status: 'finished' });
    expect(() => update({ status: 'active' })).toThrow(/immutable/);
    const next = register({
      expectedRevision: current.revision,
      task: task('next', { branch: 'feat/agt02', worktree: join(dir, 'agt02') }),
    });
    expect(next.state.tasks.map((t) => t.status)).toEqual(['finished', 'planned']);
  });
  it('does not expire stale tasks or infer merge completion', () => {
    const current = register();
    expect(readRegistry({ cwd })).toEqual(current);
    expect(() =>
      register({
        expectedRevision: current.revision,
        now: later,
        task: task('next', { branch: 'feat/agt02' }),
      }),
    ).toThrow(/duplicate active ownership/);
  });
  it('fails closed on corrupted JSON, unsupported versions and symbolic refs', () => {
    for (const value of [
      'not JSON',
      JSON.stringify({ schemaVersion: 2, generation: 0, tasks: [] }),
    ]) {
      const blob = git(['hash-object', '-w', '--stdin'], value);
      git(['update-ref', registryRef, blob]);
      expect(() => readRegistry({ cwd })).toThrow(/registry/);
      expect(() => register()).toThrow(/registry/);
      expect(git(['rev-parse', registryRef])).toBe(blob);
    }
    git(['update-ref', '-d', registryRef]);
    git(['symbolic-ref', registryRef, 'refs/heads/main']);
    expect(() => readRegistry({ cwd })).toThrow(/symbolic/);
    expect(git(['rev-parse', 'main'])).toBe(head);
  });
  it('allows only one concurrent writer for the same revision', async () => {
    const modulePath = fileURLToPath(new URL('./agent-registry.mjs', import.meta.url));
    const run = (id) =>
      new Promise((resolve, reject) => {
        const source = `import { registerTask } from ${JSON.stringify(modulePath)};
        try { registerTask(${JSON.stringify({ cwd, expectedRevision: null, task: task(id), now })}); }
        catch { process.exitCode = 1; }`;
        const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
          stdio: 'ignore',
        });
        child.on('error', reject);
        child.on('exit', resolve);
      });
    expect((await Promise.all([run('first'), run('second')])).sort()).toEqual([0, 1]);
    expect(readRegistry({ cwd }).state.tasks).toHaveLength(1);
  });
});
