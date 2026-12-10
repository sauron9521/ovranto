import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const scripts = fileURLToPath(new URL('.', import.meta.url));
let dir, root, remote, base, env, prFile, hookLog, body;
const git = (cwd, ...args) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();

function cli(script, args, cwd = root, actor = {}) {
  return spawnSync(process.execPath, [join(scripts, script + '.mjs'), ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...env, OVRANTO_AGENT_TASK_ID: actor.id ?? '', OVRANTO_AGENT_OWNER: actor.owner ?? '' },
  });
}
function ok(result) {
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}
function agent(args, cwd = root) {
  return cli('agent-cli', args, cwd);
}
function apply(args, cwd = root) {
  const plan = ok(agent(args, cwd));
  return ok(
    agent([...args, '--apply', '--reviewed', '--revision', plan.revision ?? 'absent'], cwd),
  );
}
function task(id, scope) {
  const actor = {
    id,
    owner: id + '-agent',
    title: id,
    scopes: [scope],
    branch: 'feat/' + id,
    worktree: join(dir, id),
    baseSha: base,
    issueNumber: null,
    dependencies: [],
  };
  const file = join(dir, id + '.json');
  writeFileSync(file, JSON.stringify(actor));
  return { ...actor, file };
}
function identity(actor) {
  return ['--id', actor.id, '--owner', actor.owner];
}
function start(actor) {
  ok(
    cli(
      'git-task',
      ['start', '--branch', actor.branch, '--path', actor.worktree, '--apply'],
      root,
      actor,
    ),
  );
  apply(['heartbeat', ...identity(actor)], actor.worktree);
}
function commit(actor, name) {
  const file = join(actor.worktree, name);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, actor.id);
  git(actor.worktree, 'add', '--', name);
  git(actor.worktree, 'commit', '-m', actor.id);
  return git(actor.worktree, 'rev-parse', 'HEAD');
}
function publish(actor) {
  return cli(
    'git-task',
    ['pr', '--title', actor.title, '--body-file', body, '--apply'],
    actor.worktree,
    actor,
  );
}
function prs() {
  return JSON.parse(readFileSync(prFile, 'utf8'));
}
function attach(actor, number) {
  return apply(['heartbeat', ...identity(actor), '--pr', String(number)], actor.worktree);
}
function merge(actor, number) {
  // Simulate the owner's squash merge, not a tool-initiated GitHub merge.
  git(root, 'merge', '--squash', actor.branch);
  git(root, 'commit', '-m', 'owner squash ' + actor.id);
  const merged = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', 'origin', 'main');
  git(root, 'push', 'origin', '--delete', actor.branch);
  writeFileSync(
    prFile,
    JSON.stringify(
      prs().map((pr) =>
        pr.number === number ? { ...pr, state: 'MERGED', mergeCommit: { oid: merged } } : pr,
      ),
    ),
  );
  return merged;
}
function race(script, args, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(scripts, script + '.mjs'), ...args], {
      cwd,
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let error = '';
    child.stderr.on('data', (chunk) => {
      error += chunk;
    });
    child.on('error', reject);
    child.on('exit', (status) => resolve({ status, error }));
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ovranto-agent-parallel-'));
  root = join(dir, 'repo');
  remote = join(dir, 'remote.git');
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  base = git(root, 'rev-parse', 'HEAD');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-u', 'origin', 'main');
  prFile = join(dir, 'prs.json');
  hookLog = join(dir, 'hooks.log');
  body = join(dir, 'body.md');
  writeFileSync(prFile, '[]');
  writeFileSync(body, 'Fixture summary and checks');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const actualGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const gitShim = join(bin, 'git');
  writeFileSync(
    gitShim,
    '#!/bin/sh\nif [ "$1" = remote ] && [ "$2" = get-url ]; then printf "%s\\n" https://github.com/example/repo.git; else exec ' +
      actualGit +
      ' "$@"; fi\n',
  );
  chmodSync(gitShim, 0o700);
  const gh = join(bin, 'gh');
  writeFileSync(
    gh,
    '#!' +
      process.execPath +
      '\n' +
      `
const fs = require('node:fs');
const cp = require('node:child_process');
const args = process.argv.slice(2);
const get = (key) => args[args.indexOf(key) + 1];
const file = process.env.FIXTURE_PRS;
const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const pr of rows) {
  if (pr.state === 'OPEN') pr.headRefOid = cp.execFileSync(process.env.FIXTURE_GIT,
    ['--git-dir=' + process.env.FIXTURE_REMOTE, 'rev-parse', 'refs/heads/' + pr.headRefName],
    { encoding: 'utf8' }).trim();
}

if (args[0] !== 'pr') process.exit(1);
if (args[1] === 'list') {
  const result = rows.filter(p => (get('--state') === 'all' || p.state.toLowerCase() === get('--state'))
    && (!args.includes('--head') || p.headRefName === get('--head')));
  console.log(JSON.stringify(result));
} else if (args[1] === 'view') {
  const result = rows.find(p => p.number === Number(args[2]));
  if (!result) process.exit(1);
  console.log(JSON.stringify(result));
} else if (args[1] === 'create') {
  if (fs.existsSync(process.env.FIXTURE_FAIL)) {
    fs.unlinkSync(process.env.FIXTURE_FAIL);
    console.error('simulated PR creation failure');
    process.exit(1);
  }
  const name = get('--head');
  const head = cp.execFileSync(process.env.FIXTURE_GIT,
    ['--git-dir=' + process.env.FIXTURE_REMOTE, 'rev-parse', 'refs/heads/' + name],
    { encoding: 'utf8' }).trim();
  const number = rows.length + 1;
  const url = 'https://github.com/example/repo/pull/' + number;
  rows.push({ number, url, state: 'OPEN', headRefName: name, headRefOid: head,
    headRepository: { nameWithOwner: 'example/repo' }, baseRefName: get('--base'), mergeCommit: null });
  fs.writeFileSync(file, JSON.stringify(rows));
  console.log(url);
} else process.exit(1);
`,
  );
  chmodSync(gh, 0o700);
  const hook = join(root, '.git/hooks/pre-push');
  writeFileSync(
    hook,
    '#!/bin/sh\n[ -n "$FIXTURE_HOOKS" ] || exit 0\nprintf "%s\\n" "$PWD" >> "$FIXTURE_HOOKS"\n',
  );
  chmodSync(hook, 0o700);
  env = {
    ...process.env,
    PATH: bin + ':' + process.env.PATH,
    FIXTURE_PRS: prFile,
    FIXTURE_REMOTE: remote,
    FIXTURE_GIT: actualGit,
    FIXTURE_HOOKS: hookLog,
    FIXTURE_FAIL: join(dir, 'fail-once'),
  };
  // Fixture-side owner pushes do not use the fixture hook.
  git(root, 'config', 'core.hooksPath', join(root, '.git/hooks'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(process.platform !== 'linux')('AGT07 parallel operator lifecycle', () => {
  it('coordinates two sessions through registration, isolation, scope, squash merges and maintenance', async () => {
    const trainer = task('trainer', 'apps/trainer/src');
    const admin = task('admin', 'apps/admin/src');
    for (const actor of [trainer, admin]) {
      expect(ok(agent(['start', '--file', actor.file])).revision).toBeNull();
    }
    const attempts = await Promise.all(
      [trainer, admin].map((actor) =>
        race('agent-cli', [
          'start',
          '--file',
          actor.file,
          '--apply',
          '--reviewed',
          '--revision',
          'absent',
        ]),
      ),
    );
    expect(attempts.map((a) => a.status).sort()).toEqual([0, 1]);
    const loser = attempts[0].status === 0 ? admin : trainer;
    apply(['start', '--file', loser.file]);
    for (const actor of [trainer, admin]) start(actor);
    const overlap = task('overlap', 'apps/trainer/src/editor.ts');
    const conflict = agent(['check', '--file', overlap.file]);
    expect(conflict.status).toBe(2);
    expect(JSON.parse(conflict.stdout).status).toBe('blocked');
    expect(ok(agent(['status'], admin.worktree)).tasks.map((t) => t.status)).toEqual([
      'active',
      'active',
    ]);
    expect(cli('git-sync', ['--apply', '--exclusive']).stderr).toMatch(
      /no active registered claims/,
    );
    const trainerHead = commit(trainer, 'apps/trainer/src/editor.ts');
    const adminHead = commit(admin, 'apps/admin/src/dashboard.ts');
    expect(existsSync(join(trainer.worktree, 'apps/admin/src/dashboard.ts'))).toBe(false);
    expect(existsSync(join(admin.worktree, 'apps/trainer/src/editor.ts'))).toBe(false);
    for (const actor of [trainer, admin]) apply(['heartbeat', ...identity(actor)], actor.worktree);
    expect(ok(publish(trainer)).sha).toBe(trainerHead);
    expect(attach(trainer, 1).task.status).toBe('pr-open');
    const revisedHead = commit(trainer, 'apps/trainer/src/editor-revision.ts');
    const updateArgs = ['pr', '--update', '--expected-head', trainerHead];
    expect(cli('git-task', updateArgs, trainer.worktree, admin).status).not.toBe(0);
    expect(ok(cli('git-task', updateArgs, trainer.worktree, trainer)).action).toBe('update-plan');
    expect(ok(cli('git-task', [...updateArgs, '--apply'], trainer.worktree, trainer)).sha).toBe(
      revisedHead,
    );
    expect(ok(cli('git-task', [...updateArgs, '--apply'], trainer.worktree, trainer)).action).toBe(
      'already-updated',
    );
    expect(attach(trainer, 1).task.headSha).toBe(revisedHead);
    // Preserve the simulated GitHub merged head after deleting its branch.
    writeFileSync(
      prFile,
      JSON.stringify(
        prs().map((pr) => (pr.number === 1 ? { ...pr, headRefOid: revisedHead } : pr)),
      ),
    );
    const merged = merge(trainer, 1);
    expect(merged).not.toBe(trainerHead);
    expect(apply(['finish', ...identity(trainer)], trainer.worktree).task.status).toBe('finished');
    expect(publish(admin).stderr).toMatch(/verified current main/);
    // Non-rewriting update before initial publication of the second task.
    git(admin.worktree, 'merge', '--no-edit', 'origin/main');
    const updated = git(admin.worktree, 'rev-parse', 'HEAD');
    expect(updated).not.toBe(adminHead);
    apply(['heartbeat', ...identity(admin)], admin.worktree);
    expect(ok(publish(admin)).sha).toBe(updated);
    expect(attach(admin, 2).task.status).toBe('pr-open');
    merge(admin, 2);
    expect(apply(['finish', ...identity(admin)], admin.worktree).task.status).toBe('finished');
    const status = ok(agent(['status']));
    expect(status.tasks.map((t) => t.status)).toEqual(['finished', 'finished']);
    expect(readFileSync(hookLog, 'utf8').trim().split('\n')).toEqual([
      trainer.worktree,
      trainer.worktree,
      admin.worktree,
    ]);
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(git(root, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n')).toEqual([
      'apps/admin/src/dashboard.ts',
      'apps/trainer/src/editor-revision.ts',
      'apps/trainer/src/editor.ts',
    ]);
    expect(cli('git-sync', ['--apply', '--exclusive']).status).toBe(0);
    // Completion does not delete worktrees.
    expect(existsSync(trainer.worktree)).toBe(true);
    expect(existsSync(admin.worktree)).toBe(true);
  }, 30000);

  it('recovers a pushed task after main advances without losing the original claim', () => {
    const actor = task('admin', 'apps/admin/src');
    apply(['start', '--file', actor.file]);
    start(actor);
    const oldHead = commit(actor, 'apps/admin/src/account.ts');
    apply(['heartbeat', ...identity(actor)], actor.worktree);
    writeFileSync(env.FIXTURE_FAIL, '');
    expect(publish(actor).status).toBe(1);
    expect(prs()).toEqual([]);
    git(root, 'commit', '--allow-empty', '-m', 'main advanced');
    git(root, 'push', 'origin', 'main');
    expect(publish(actor).stderr).toMatch(/verified current main/);
    git(actor.worktree, 'merge', '--no-edit', 'origin/main');
    const head = git(actor.worktree, 'rev-parse', 'HEAD');
    const args = [
      'pr',
      '--resume-published',
      '--expected-head',
      oldHead,
      '--title',
      actor.title,
      '--body-file',
      body,
    ];
    expect(cli('git-task', args, actor.worktree, { ...actor, owner: 'other' }).status).not.toBe(0);
    expect(ok(cli('git-task', args, actor.worktree, actor)).action).toBe('resume-publication-plan');
    expect(git(remote, 'rev-parse', 'refs/heads/' + actor.branch)).toBe(oldHead);
    writeFileSync(env.FIXTURE_FAIL, '');
    expect(cli('git-task', [...args, '--apply'], actor.worktree, actor).status).toBe(1);
    expect(git(remote, 'rev-parse', 'refs/heads/' + actor.branch)).toBe(head);
    expect(ok(agent(['status'])).tasks[0]).toMatchObject({
      status: 'active',
      headSha: oldHead,
      prNumber: null,
    });
    expect(ok(cli('git-task', [...args, '--apply'], actor.worktree, actor)).sha).toBe(head);
    expect(ok(cli('git-task', [...args, '--apply'], actor.worktree, actor)).action).toBe(
      'already-open',
    );
    expect(prs()).toHaveLength(1);
    expect(attach(actor, 1).task.headSha).toBe(head);
    expect(readFileSync(hookLog, 'utf8').trim().split('\n')).toEqual([
      actor.worktree,
      actor.worktree,
    ]);
  }, 30000);

  it('retains a claim after a successful push but failed PR creation and retries the exact head', () => {
    const actor = task('trainer', 'apps/trainer/src');
    apply(['start', '--file', actor.file]);
    start(actor);
    const head = commit(actor, 'apps/trainer/src/editor.ts');
    apply(['heartbeat', ...identity(actor)], actor.worktree);
    writeFileSync(env.FIXTURE_FAIL, '');
    expect(publish(actor).status).toBe(1);
    expect(git(remote, 'rev-parse', 'refs/heads/' + actor.branch)).toBe(head);
    expect(prs()).toEqual([]);
    expect(ok(agent(['status'])).tasks[0]).toMatchObject({
      status: 'active',
      headSha: head,
      prNumber: null,
    });
    expect(cli('git-sync', ['--apply', '--exclusive']).stderr).toMatch(
      /no active registered claims/,
    );
    expect(ok(publish(actor)).sha).toBe(head);
    expect(attach(actor, 1).task.status).toBe('pr-open');
    expect(readFileSync(hookLog, 'utf8').trim().split('\n')).toEqual([actor.worktree]);
  }, 20000);
});
