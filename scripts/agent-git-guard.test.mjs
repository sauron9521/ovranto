import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertTaskDiffScope, withGitGuard } from './agent-git-guard.mjs';
import { readRegistry, registerTask, updateTask } from './agent-registry.mjs';
import { withRepositoryLock } from './agent-lock.mjs';
import { inspectRepository } from './git-hygiene.mjs';
import { publishTask, startTask } from './git-task.mjs';

const tools = fileURLToPath(new URL('.', import.meta.url));
let dir, cwd, origin, base, path, body;
const identity = { id: 'trainer-task', owner: 'trainer-agent' };
function git(at, ...args) {
  return execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
    {
      cwd: at,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();
}
function register(extra = {}) {
  return registerTask({
    cwd,
    expectedRevision: readRegistry({ cwd }).revision,
    task: {
      ...identity,
      title: 'Trainer work',
      branch: 'feat/trainer-task',
      worktree: path,
      baseSha: base,
      issueNumber: null,
      scopes: ['apps/trainer'],
      dependencies: [],
      ...extra,
    },
  });
}
function update(changes) {
  return updateTask({
    cwd,
    expectedRevision: readRegistry({ cwd }).revision,
    ...identity,
    changes,
  });
}
function cli(script, args, at = cwd, actor = identity) {
  return spawnSync(process.execPath, [join(tools, script + '.mjs'), ...args], {
    cwd: at,
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      OVRANTO_AGENT_TASK_ID: actor.id ?? '',
      OVRANTO_AGENT_OWNER: actor.owner ?? '',
    },
  });
}
function startArgs() {
  return ['start', '--branch', 'feat/trainer-task', '--path', path, '--apply'];
}
function activate() {
  register();
  expect(cli('git-task', startArgs()).status).toBe(0);
  update({ status: 'active', headSha: base });
}
function commitFile(file, content = 'change') {
  const full = join(path, file);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
  git(path, 'add', '--', file);
  git(path, 'commit', '-m', 'task change');
  return git(path, 'rev-parse', 'HEAD');
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ovranto-agent-guard-'));
  cwd = join(dir, 'repo');
  origin = join(dir, 'remote');
  path = join(dir, 'task');
  body = join(dir, 'body.md');
  execFileSync('git', ['init', '-q', '-b', 'main', cwd]);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  mkdirSync(join(cwd, 'apps/trainer'), { recursive: true });
  writeFileSync(join(cwd, 'apps/trainer/original.ts'), 'original');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-m', 'base');
  base = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'remote', 'add', 'origin', origin);
  git(cwd, 'push', '-u', 'origin', 'main');
  writeFileSync(body, 'Summary and checks');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(process.platform !== 'linux')('AGT06 guarded Git lifecycle', () => {
  it('keeps legacy mode while registry is absent without initializing it', () => {
    expect(cli('git-task', startArgs(), cwd, {}).status).toBe(0);
    expect(readRegistry({ cwd }).revision).toBeNull();
  });
  it('allows new tasks without identity in committed single-agent mode while preserving legacy claims', () => {
    register();
    const before = readRegistry({ cwd });
    writeFileSync(
      join(cwd, 'git-coordination-mode.json'),
      JSON.stringify({ mode: 'single-agent' }),
    );
    git(cwd, 'add', 'git-coordination-mode.json');
    git(cwd, 'commit', '-m', 'retire registry');
    git(cwd, 'push', 'origin', 'main');
    const newPath = join(dir, 'new-task');
    expect(
      cli('git-task', ['start', '--branch', 'feat/new-task', '--path', newPath, '--apply'], cwd, {})
        .status,
    ).toBe(0);
    expect(readRegistry({ cwd })).toEqual(before);
    expect(() => withGitGuard({ cwd, action: 'maintenance' }, () => true)).toThrow(
      /active registered claims/,
    );
    expect(() =>
      withGitGuard({ cwd: newPath, action: 'publish', identity: {} }, ({ task }) => task),
    ).not.toThrow();
    expect(() => withGitGuard({ cwd: newPath, action: 'update-pr' }, () => true)).toThrow(
      /retired/,
    );
    expect(readRegistry({ cwd })).toEqual(before);
  });
  it('does not allow an uncommitted mode file to bypass the registry', () => {
    register();
    writeFileSync(
      join(cwd, 'git-coordination-mode.json'),
      JSON.stringify({ mode: 'single-agent' }),
    );
    expect(cli('git-task', startArgs(), cwd, {}).stderr).toMatch(/identity required/);
  });
  it('requires exact planned owner, branch and worktree once initialized', () => {
    register();
    for (const actor of [{}, { ...identity, owner: 'other' }])
      expect(cli('git-task', startArgs(), cwd, actor).stderr).toMatch(/identity required/);
    const different = ['start', '--branch', 'feat/other', '--path', path, '--apply'];
    expect(cli('git-task', different).stderr).toMatch(/planned branch/);
    expect(existsSync(path)).toBe(false);
    expect(cli('git-task', startArgs()).status).toBe(0);
    expect(cli('git-task', startArgs()).status).not.toBe(0);
  });
  it('refuses starting a registered task when its planned base advances', () => {
    register();
    git(cwd, 'commit', '--allow-empty', '-m', 'new main');
    git(cwd, 'push', 'origin', 'main');
    expect(cli('git-task', startArgs()).stderr).toMatch(/base changed/);
    expect(existsSync(path)).toBe(false);
    expect(readRegistry({ cwd }).state.tasks[0].status).toBe('planned');
  });
  it('blocks registered conflicts and refuses publication before heartbeat', () => {
    register();
    expect(cli('git-task', startArgs()).status).toBe(0);
    expect(cli('git-task', ['pr', '--title', 'PR', '--body-file', body], path).stderr).toMatch(
      /active task/,
    );
    update({ status: 'active', headSha: base });
    commitFile('apps/trainer/own.ts');
    expect(cli('git-task', ['pr', '--title', 'PR', '--body-file', body], path).stderr).toMatch(
      /HEAD differs/,
    );
  });
  it('checks committed net scope, including deletes and both sides of a rename', () => {
    activate();
    const head = commitFile('apps/trainer/own.ts');
    expect(assertTaskDiffScope({ cwd: path, base, head, scopes: ['apps/trainer'] })).toEqual([
      'apps/trainer/own.ts',
    ]);
    mkdirSync(join(path, 'apps/admin'));
    renameSync(join(path, 'apps/trainer/original.ts'), join(path, 'apps/admin/original.ts'));
    git(path, 'add', '-A');
    git(path, 'commit', '-m', 'cross scope rename');
    const moved = git(path, 'rev-parse', 'HEAD');
    expect(() =>
      assertTaskDiffScope({ cwd: path, base, head: moved, scopes: ['apps/trainer'] }),
    ).toThrow(/apps\/admin\/original.ts/);
    expect(() =>
      assertTaskDiffScope({ cwd: path, base, head: moved, scopes: ['apps/admin'] }),
    ).toThrow(/apps\/trainer\/original.ts/);
  });
  it('blocks out-of-scope publishing before GitHub query or push', () => {
    activate();
    const head = commitFile('apps/admin/outside.ts');
    const task = update({ headSha: head }).state.tasks[0];
    const options = {
      cwd: path,
      title: 'PR',
      bodyFile: body,
      apply: true,
      getRepository: () => 'owner/repo',
      github: () => {
        throw new Error('unexpected GitHub call');
      },
    };
    expect(() =>
      withGitGuard({ cwd: path, action: 'publish', identity }, ({ task }) =>
        publishTask({ ...options, registeredTask: task }),
      ),
    ).toThrow(/outside registered scope/);
    expect(task.headSha).toBe(head);
    expect(git(origin, 'for-each-ref', '--format=%(refname)', 'refs/heads/feat')).toBe('');
  });
  it('publishes exact scoped commit under the guard using the native pre-push hook', () => {
    activate();
    const head = commitFile('apps/trainer/own.ts');
    update({ headSha: head });
    const hook = join(cwd, '.git/hooks/pre-push');
    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    chmodSync(hook, 0o700);
    const result = withGitGuard({ cwd: path, action: 'publish', identity }, ({ task }) =>
      publishTask({
        cwd: path,
        title: 'PR',
        bodyFile: body,
        apply: true,
        registeredTask: task,
        getRepository: () => 'owner/repo',
        github: (_cwd, args) =>
          args[1] === 'list' ? '[]' : 'https://github.com/owner/repo/pull/1',
      }),
    );
    expect(result.action).toBe('published');
    expect(git(origin, 'rev-parse', 'refs/heads/feat/trainer-task')).toBe(head);
  });
  it('blocks maintenance CLI operations while claims exist and marks claimed branches protected', () => {
    activate();
    const report = inspectRepository({ cwd });
    expect(report.branches.find((b) => b.name === 'feat/trainer-task').status).toBe(
      'registered-agent-task',
    );
    for (const [script, args] of [
      ['git-sync', ['--apply', '--exclusive']],
      ['git-worktree', ['remove', '--apply', '--exclusive', '--path', path, '--sha', base]],
      [
        'git-hygiene',
        [
          'cleanup',
          '--apply',
          '--exclusive',
          '--github',
          '--branch',
          'feat/trainer-task',
          '--sha',
          base,
        ],
      ],
      ['git-hygiene', ['restore', '--exclusive', '--branch', 'feat/trainer-task', '--sha', base]],
    ])
      expect(cli(script, args).stderr).toMatch(/no active registered claims/);
    expect(existsSync(path)).toBe(true);
    expect(git(path, 'rev-parse', 'HEAD')).toBe(base);
    expect(update({ status: 'cancelled' }).state.tasks[0].status).toBe('cancelled');
    expect(cli('git-sync', ['--apply', '--exclusive']).status).toBe(0);
  });
  it('refuses competing guarded CLI operations while another worktree holds the lock', () => {
    register();
    withRepositoryLock({ cwd }, () => {
      expect(cli('git-task', startArgs()).stderr).toMatch(/repository is busy/);
    });
    expect(existsSync(path)).toBe(false);
    expect(cli('git-task', startArgs()).status).toBe(0);
  });
});
