import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAgentArgs, runAgentCommand } from './agent-cli.mjs';
import { readRegistry, registerTask } from './agent-registry.mjs';

let dir, cwd, remote, base, path, file, prFile;
const cli = fileURLToPath(new URL('./agent-cli.mjs', import.meta.url));
const owner = ['--id', 'task-a', '--owner', 'agent-one'];
function git(args, at = cwd) {
  return execFileSync('git', args, {
    cwd: at,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function call(args, at = cwd) {
  return runAgentCommand(parseAgentArgs(args), { cwd: at });
}
function apply(args, at = cwd, revision = readRegistry({ cwd }).revision) {
  return call([...args, '--apply', '--reviewed', '--revision', revision ?? 'absent'], at);
}
function writeTask(id = 'task-a', extra = {}) {
  const value = {
    id,
    owner: 'agent-one',
    title: 'Task ' + id,
    scopes: ['docs/a.md'],
    branch: 'feat/' + id,
    worktree: join(dir, id),
    baseSha: base,
    issueNumber: null,
    dependencies: [],
    ...extra,
  };
  const out = join(dir, id + '.json');
  writeFileSync(out, JSON.stringify(value));
  return out;
}
function activate() {
  apply(['start', '--file', file]);
  git(['worktree', 'add', '-b', 'feat/task-a', path, base]);
  return apply(['heartbeat', ...owner], path);
}
function setPr(state, head, mergeCommit = null, extra = {}) {
  writeFileSync(
    prFile,
    JSON.stringify({
      number: 123,
      state,
      headRefName: 'feat/task-a',
      headRefOid: head,
      baseRefName: 'main',
      headRepository: { nameWithOwner: 'example/repo' },
      mergeCommit: mergeCommit ? { oid: mergeCommit } : null,
      ...extra,
    }),
  );
}
function publishFixture() {
  activate();
  git(
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-qm',
      'task',
    ],
    path,
  );
  const head = git(['rev-parse', 'HEAD'], path);
  git(['push', 'origin', 'HEAD:refs/heads/feat/task-a'], path);
  setPr('OPEN', head);
  apply(['heartbeat', ...owner, '--pr', '123'], path);
  return head;
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ovranto-agent-cli-'));
  cwd = join(dir, 'repo');
  remote = join(dir, 'remote.git');
  path = join(dir, 'task-a');
  execFileSync('git', ['init', '-q', '-b', 'main', cwd]);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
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
  // Local transport for Git; report the canonical GitHub URL to the origin
  // validation helper via a small fixture shim.
  git(['remote', 'add', 'origin', remote]);
  git(['push', '-u', 'origin', 'main']);
  prFile = join(dir, 'pr.json');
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
    `#!/bin/sh
case "$1:$2" in
  pr:view) cat "$TEST_PR_FILE";;
  pr:checks) cat "$TEST_PR_FILE.checks";;
  pr:list) if [ -n "$TEST_PR_LIST_FILE" ]; then cat "$TEST_PR_LIST_FILE"; else echo "[]"; fi;;
  run:list)
    case "$*" in
      *416593012*) echo '[{"databaseId":1}]';;
      *418574699*) echo '[{"databaseId":2}]';;
      *) exit 1;;
    esac;;
  run:view) cat "$TEST_PR_FILE.run-$3";;
  *) exit 1;;
esac
`,
  );
  chmodSync(gh, 0o700);
  vi.stubEnv('PATH', bin + ':' + process.env.PATH);
  vi.stubEnv('TEST_PR_FILE', prFile);
  file = writeTask();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform !== 'linux')('AGT05 coordination CLI', () => {
  it('retires registry mutations while preserving read-only status', () => {
    const before = readRegistry({ cwd });
    writeFileSync(
      join(cwd, 'git-coordination-mode.json'),
      JSON.stringify({ mode: 'single-agent' }),
    );
    git(['add', 'git-coordination-mode.json']);
    git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-m',
      'retire registry',
    ]);
    expect(() => call(['start', '--file', file])).toThrow(/Registry retired/);
    expect(() => call(['status'])).not.toThrow();
    expect(readRegistry({ cwd })).toEqual(before);
  });
  it('parses strict command-specific flags and requires explicit reviewed revision', () => {
    expect(
      parseAgentArgs(['start', '--file', file, '--apply', '--reviewed', '--revision', 'absent'])
        .revision,
    ).toBeNull();
    for (const argv of [
      ['status', '--apply'],
      ['start', '--file', file, '--apply'],
      ['heartbeat', ...owner, '--pr', '0'],
      ['finish', '--id', 'task-a'],
      ['check', '--file', file, ...owner],
      ['doctor', '--unknown'],
      ['start', '--file', file, '--file', file],
    ])
      expect(() => parseAgentArgs(argv)).toThrow();
  });
  function handoff(head = base) {
    return ['handoff', ...owner, '--to-owner', 'agent-two', '--expected-head', head];
  }
  it('hands off a clean active task without changing its scope, head or worktree', () => {
    const active = activate();
    const plan = call(handoff(), path);
    expect(plan).toMatchObject({
      action: 'handoff-plan',
      fromOwner: 'agent-one',
      toOwner: 'agent-two',
      headSha: base,
      status: 'active',
      revision: active.revision,
    });
    expect(readRegistry({ cwd }).revision).toBe(active.revision);
    expect(() => apply(handoff(), cwd)).toThrow(/owned task worktree/);
    expect(() => apply(handoff(), path, 'a'.repeat(40))).toThrow(/revision changed/);
    const next = apply(handoff(), path);
    expect(next.task).toEqual({
      ...active.task,
      owner: 'agent-two',
      updatedAt: next.task.updatedAt,
    });
    expect(next.action).toBe('handed-off');
    expect(() => call(['check', ...owner], path)).toThrow(/ownership/);
    expect(() => apply(['heartbeat', ...owner], path)).toThrow(/ownership/);
    expect(apply(['heartbeat', '--id', 'task-a', '--owner', 'agent-two'], path).task.owner).toBe(
      'agent-two',
    );
    expect(call(['check', '--file', writeTask('other', { owner: 'agent-three' })]).status).toBe(
      'blocked',
    );
  });
  it('refuses handoff of planned, dirty, wrong-head and unrecorded commit states', () => {
    apply(['start', '--file', file]);
    expect(() => apply(handoff(), cwd)).toThrow(/started task/);
    git(['worktree', 'add', '-b', 'feat/task-a', path, base]);
    apply(['heartbeat', ...owner], path);
    expect(() => apply(handoff('a'.repeat(40)), path)).toThrow(/recorded head/);
    writeFileSync(join(path, 'keep'), 'unpublished');
    expect(() => apply(handoff(), path)).toThrow(/clean checkout/);
    rmSync(join(path, 'keep'));
    git(
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-qm',
        'later',
      ],
      path,
    );
    expect(() => apply(handoff(), path)).toThrow(/recorded head/);
    expect(readRegistry({ cwd }).state.tasks[0].owner).toBe('agent-one');
  });
  it('refuses handoff with an unrecorded remote publication', () => {
    activate();
    git(['push', 'origin', 'HEAD:refs/heads/feat/task-a'], path);
    expect(() => apply(handoff(), path)).toThrow(/live remote branch/);
    expect(readRegistry({ cwd }).state.tasks[0].owner).toBe('agent-one');
  });
  it('hands off the exact recorded open PR and refuses mismatching or closed PR evidence', () => {
    const head = publishFixture();
    setPr('CLOSED', head);
    expect(() => apply(handoff(head), path)).toThrow(/exact open task head/);
    setPr('OPEN', base);
    expect(() => apply(handoff(head), path)).toThrow(/exact open task head/);
    setPr('OPEN', head);
    const before = readRegistry({ cwd }).state.tasks[0];
    const next = apply(handoff(head), path);
    expect(next.task).toEqual({ ...before, owner: 'agent-two', updatedAt: next.task.updatedAt });
    expect(next.task).toMatchObject({ status: 'pr-open', prNumber: 123, headSha: head });
    expect(() => apply(['heartbeat', ...owner, '--pr', '123'], path)).toThrow(/ownership/);
    expect(
      apply(['heartbeat', '--id', 'task-a', '--owner', 'agent-two', '--pr', '123'], path).task
        .status,
    ).toBe('pr-open');
  });
  it('refuses handoff if committed changes exceed registered scope', () => {
    activate();
    writeFileSync(join(path, 'outside.md'), 'outside scope');
    git(['add', 'outside.md'], path);
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'outside'],
      path,
    );
    const active = apply(['heartbeat', ...owner], path);
    expect(() => apply(handoff(active.task.headSha), path)).toThrow(/outside registered scope/);
    expect(readRegistry({ cwd }).state.tasks[0].owner).toBe('agent-one');
  });
  it('validates handoff flags before inspection', () => {
    for (const argv of [
      ['handoff', ...owner],
      ['handoff', ...owner, '--to-owner', 'agent-one', '--expected-head', base],
      ['handoff', ...owner, '--to-owner', 'agent-two', '--expected-head', 'abc'],
      ['handoff', ...owner, '--to-owner', 'agent-two', '--expected-head', base, '--apply'],
      ['heartbeat', ...owner, '--to-owner', 'agent-two'],
    ])
      expect(() => parseAgentArgs(argv)).toThrow();
  });
  it('cancels only reviewed unstarted reservations and preserves terminal history', () => {
    const started = apply(['start', '--file', file]);
    const refs = git(['show-ref']);
    const plan = call(['cancel', ...owner]);
    expect(plan).toMatchObject({
      action: 'cancel-plan',
      revision: started.revision,
      changes: { status: 'cancelled' },
    });
    expect(git(['show-ref'])).toBe(refs);
    expect(() => apply(['cancel', ...owner], cwd, 'a'.repeat(40))).toThrow(/revision changed/);
    expect(() => apply(['cancel', '--id', 'task-a', '--owner', 'other'])).toThrow(/ownership/);
    const cancelled = apply(['cancel', ...owner]);
    expect(cancelled).toMatchObject({
      action: 'cancelled',
      task: { status: 'cancelled', headSha: null, prNumber: null },
    });
    expect(() => apply(['cancel', ...owner])).toThrow(/terminal/);
    const other = writeTask('task-b', { branch: 'feat/task-a', worktree: path });
    expect(apply(['start', '--file', other]).task.status).toBe('planned');
    expect(readRegistry({ cwd }).state.tasks.map((t) => t.status)).toEqual([
      'cancelled',
      'planned',
    ]);
  });
  it('refuses cancellation if the planned checkout exists or has registered metadata', () => {
    apply(['start', '--file', file]);
    mkdirSync(path);
    writeFileSync(join(path, 'keep'), 'unpublished');
    expect(() => apply(['cancel', ...owner])).toThrow(/path exists/);
    rmSync(path, { recursive: true });
    git(['worktree', 'add', '-b', 'feat/task-a', path, base]);
    rmSync(path, { recursive: true });
    expect(() => apply(['cancel', ...owner])).toThrow(/worktree evidence/);
    expect(readRegistry({ cwd }).state.tasks[0].status).toBe('planned');
  });
  it('refuses cancellation for a local or remote-tracking ref or live remote branch', () => {
    apply(['start', '--file', file]);
    git(['branch', 'feat/task-a']);
    expect(() => apply(['cancel', ...owner])).toThrow(/local branch/);
    git(['branch', '-d', 'feat/task-a']);
    git(['update-ref', 'refs/remotes/origin/feat/task-a', base]);
    expect(() => apply(['cancel', ...owner])).toThrow(/remote-tracking/);
    git(['update-ref', '-d', 'refs/remotes/origin/feat/task-a']);
    git(['push', 'origin', base + ':refs/heads/feat/task-a']);
    git(['update-ref', '-d', 'refs/remotes/origin/feat/task-a']);
    expect(() => apply(['cancel', ...owner])).toThrow(/live remote branch/);
    expect(readRegistry({ cwd }).state.tasks[0].status).toBe('planned');
  });
  it('refuses cancellation with historical PR or unavailable/malformed PR evidence', () => {
    apply(['start', '--file', file]);
    vi.stubEnv('TEST_PR_LIST_FILE', prFile);
    writeFileSync(prFile, JSON.stringify([{ number: 12, headRefName: 'feat/task-a' }]));
    expect(() => apply(['cancel', ...owner])).toThrow(/PR history/);
    writeFileSync(prFile, '{}');
    expect(() => apply(['cancel', ...owner])).toThrow(/incomplete PR evidence/);
    rmSync(prFile);
    expect(() => apply(['cancel', ...owner])).toThrow();
    expect(readRegistry({ cwd }).state.tasks[0].status).toBe('planned');
  });
  it('refuses cancellation when a nonterminal task depends on the reservation', () => {
    const first = apply(['start', '--file', file]);
    registerTask({
      cwd,
      expectedRevision: first.revision,
      task: {
        id: 'dependent',
        owner: 'agent-two',
        title: 'Dependent task',
        scopes: ['docs/b.md'],
        branch: 'feat/dependent',
        worktree: join(dir, 'dependent'),
        baseSha: base,
        issueNumber: null,
        dependencies: ['task-a'],
      },
    });
    expect(() => apply(['cancel', ...owner])).toThrow(/depends on this plan/);
    expect(readRegistry({ cwd }).state.tasks.map((t) => t.status)).toEqual(['planned', 'planned']);
  });
  it('rejects cancellation of active tasks even if no PR is recorded', () => {
    activate();
    expect(() => apply(['cancel', ...owner], path)).toThrow(/only an unstarted planned task/);
    expect(readRegistry({ cwd }).state.tasks[0].status).toBe('active');
  });
  it('reports absent registry and unregistered worktrees without initializing it', () => {
    git(['worktree', 'add', '--detach', path, base]);
    expect(call(['status'])).toMatchObject({ initialized: false, tasks: [] });
    expect(call(['doctor']).issues.map((i) => i.code)).toEqual([
      'registry-absent',
      'unregistered-worktree',
    ]);
    expect(readRegistry({ cwd }).revision).toBeNull();
  });
  it('plans before mutation, reserves planned scope and rejects stale apply', () => {
    expect(call(['start', '--file', file])).toMatchObject({ action: 'start-plan', revision: null });
    expect(readRegistry({ cwd }).revision).toBeNull();
    const first = apply(['start', '--file', file]);
    expect(first.task.status).toBe('planned');
    expect(call(['check', ...owner]).status).toBe('no-registered-conflict');
    const other = writeTask('task-b', { scopes: ['docs/b.md'] });
    expect(() => apply(['start', '--file', other], cwd, null)).toThrow(/revision changed/);
    expect(readRegistry({ cwd }).state.tasks).toHaveLength(1);
  });
  it('blocks overlapping scope and rejects existing or nested checkout paths', () => {
    apply(['start', '--file', file]);
    expect(apply(['start', '--file', writeTask('task-b')])).toMatchObject({ status: 'blocked' });
    const nested = writeTask('task-c', { scopes: ['docs/c.md'], worktree: join(cwd, 'nested') });
    expect(() => call(['start', '--file', nested])).toThrow(/overlaps/);
    git(['branch', 'feat/task-d']);
    expect(() => call(['start', '--file', writeTask('task-d', { scopes: ['docs/d.md'] })])).toThrow(
      /already exists/,
    );
  });
  it('requires exact live base and canonical owner worktree for heartbeat', () => {
    expect(() =>
      call(['start', '--file', writeTask('wrong', { baseSha: 'a'.repeat(40) })]),
    ).toThrow(/base/);
    apply(['start', '--file', file]);
    git(['worktree', 'add', '-b', 'feat/task-a', path, base]);
    expect(() => apply(['heartbeat', ...owner])).toThrow(/owned task worktree/);
    expect(() => apply(['heartbeat', '--id', 'task-a', '--owner', 'wrong'], path)).toThrow(
      /ownership/,
    );
    const result = apply(['heartbeat', ...owner], path);
    expect(result.task).toMatchObject({ status: 'active', headSha: base });
  });
  it('allows only additive scope updates, rejects expansion conflict, retains blocked claims', () => {
    activate();
    apply(['start', '--file', writeTask('task-b', { scopes: ['docs/b.md'] })]);
    const scopes = join(dir, 'scopes.json');
    writeFileSync(scopes, JSON.stringify(['docs/b.md']));
    expect(() => apply(['heartbeat', ...owner, '--scopes-file', scopes], path)).toThrow(
      /cannot be removed/,
    );
    writeFileSync(scopes, JSON.stringify(['docs/a.md', 'docs/b.md']));
    expect(apply(['heartbeat', ...owner, '--scopes-file', scopes], path).status).toBe('blocked');
    expect(apply(['heartbeat', ...owner, '--blocked'], path).task.status).toBe('blocked');
    expect(readRegistry({ cwd }).state.tasks[0].scopes).toEqual(['docs/a.md']);
  });
  it('requires a matching open PR and live head before attaching it', () => {
    activate();
    setPr('OPEN', base, null, { headRefName: 'feat/other' });
    expect(() => apply(['heartbeat', ...owner, '--pr', '123'], path)).toThrow(
      /exact open task head/,
    );
    setPr('OPEN', base);
    expect(() => apply(['heartbeat', ...owner, '--pr', '123'], path)).toThrow(/remote task head/);
    git(['push', 'origin', 'HEAD:refs/heads/feat/task-a'], path);
    expect(apply(['heartbeat', ...owner, '--pr', '123'], path).task.status).toBe('pr-open');
  });
  it('finishes only verified merged PR at the exact clean recorded head', () => {
    const head = publishFixture();
    expect(() => apply(['finish', ...owner], path)).toThrow(/verified same-repository merge/);
    git(['merge', '--ff-only', head]);
    git(['push', 'origin', 'main']);
    git(['fetch', 'origin', 'main']);
    setPr('MERGED', head, head);
    writeFileSync(join(path, 'dirty.txt'), 'local');
    expect(() => apply(['finish', ...owner], path)).toThrow(/clean checkout/);
    rmSync(join(path, 'dirty.txt'));
    expect(call(['finish', ...owner], path)).toMatchObject({ action: 'finish-plan' });
    expect(apply(['finish', ...owner], path).task.status).toBe('finished');
    expect(() => call(['heartbeat', ...owner], path)).toThrow(/terminal/);
    expect(git(['rev-parse', 'HEAD'], path)).toBe(head);
  });
  function staleMergedFixture(scopePath = 'docs/a.md') {
    const recordedHead = publishFixture();
    mkdirSync(join(path, 'docs'), { recursive: true });
    writeFileSync(join(path, scopePath), 'reviewed result');
    git(['add', scopePath], path);
    const commit = (at, title) =>
      git(
        ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', title],
        at,
      );
    commit(path, 'updated head');
    const head = git(['rev-parse', 'HEAD'], path);
    git(['push', 'origin', 'HEAD:refs/heads/feat/task-a'], path);
    git(['merge', '--squash', head]);
    commit(cwd, 'squash');
    const merge = git(['rev-parse', 'HEAD']);
    git(['push', 'origin', 'main']);
    git(['reset', '--hard', recordedHead], path);
    setPr('MERGED', head, merge);
    const writeRun = (number, names, extra = {}) =>
      writeFileSync(
        prFile + '.run-' + number,
        JSON.stringify({
          headSha: head,
          headBranch: 'feat/task-a',
          event: 'pull_request',
          status: 'completed',
          conclusion: 'success',
          jobs: names.map((name) => ({ name, status: 'completed', conclusion: 'success' })),
          ...extra,
        }),
      );
    writeRun(1, ['Quality / Node 24', 'API e2e / PostgreSQL 17']);
    writeRun(2, ['Web / Real API and PostgreSQL']);
    writeFileSync(
      prFile + '.checks',
      JSON.stringify([
        {
          name: 'Quality / Node 24',
          state: 'SUCCESS',
          link: 'https://github.com/example/repo/actions/runs/1/job/1',
        },
        {
          name: 'API e2e / PostgreSQL 17',
          state: 'SUCCESS',
          link: 'https://github.com/example/repo/actions/runs/1/job/2',
        },
        {
          name: 'Web / Real API and PostgreSQL',
          state: 'SUCCESS',
          link: 'https://github.com/example/repo/actions/runs/2/job/3',
        },
      ]),
    );
    return {
      args: ['reconcile-merged', ...owner, '--expected-head', head, '--merge-commit', merge],
      recordedHead,
      head,
      merge,
      writeRun,
    };
  }

  it('reconciles a reviewed stale head without modifying the worktree or branch', () => {
    const { args, recordedHead, head, merge } = staleMergedFixture();
    const before = readRegistry({ cwd });
    expect(call(args, path)).toMatchObject({
      action: 'reconcile-merged-plan',
      changes: { headSha: head, status: 'finished' },
      evidence: { recordedHead, checkoutHead: recordedHead, mergedHead: head, mergeCommit: merge },
    });
    expect(readRegistry({ cwd }).revision).toBe(before.revision);
    expect(() => apply(args, path, base)).toThrow(/revision changed/);
    expect(apply(args, path, before.revision)).toMatchObject({
      action: 'reconciled',
      task: { headSha: head, status: 'finished', prNumber: 123, scopes: ['docs/a.md'] },
    });
    expect(git(['rev-parse', 'HEAD'], path)).toBe(recordedHead);
    expect(git(['status', '--porcelain'], path)).toBe('');
  });

  it('preserves the claim when CI evidence belongs to another head or lacks a required job', () => {
    const { args, recordedHead, writeRun } = staleMergedFixture();
    const before = readRegistry({ cwd });
    writeRun(2, ['Web / Real API and PostgreSQL'], { headSha: recordedHead });
    expect(() => apply(args, path)).toThrow(/exact-head checks/);
    writeRun(2, []);
    expect(() => apply(args, path)).toThrow(/exact-head checks/);
    expect(readRegistry({ cwd }).revision).toBe(before.revision);
  });

  it('preserves the claim if the merged change exceeds its registered scope', () => {
    const { args } = staleMergedFixture('docs/foreign.md');
    const before = readRegistry({ cwd });
    expect(() => apply(args, path)).toThrow(/scope/i);
    expect(readRegistry({ cwd }).revision).toBe(before.revision);
  });

  it('rejects a dirty worktree and a squash tree different from the claimed head', () => {
    const { args, head } = staleMergedFixture();
    writeFileSync(join(path, 'dirty.txt'), 'preserve');
    expect(() => apply(args, path)).toThrow(/clean owned checkout/);
    rmSync(join(path, 'dirty.txt'));
    const wrongMerge = git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit-tree',
      base + '^{tree}',
      '-p',
      base,
      '-m',
      'wrong squash',
    ]);
    git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'merge',
      '--no-ff',
      '--no-edit',
      wrongMerge,
    ]);
    git(['push', 'origin', 'main']);
    setPr('MERGED', head, wrongMerge);
    expect(() => apply([...args.slice(0, -1), wrongMerge], path)).toThrow(/trees differ/);
  });

  it('allows only one concurrent CLI registration from the same reviewed revision', async () => {
    const other = writeTask('task-b', { scopes: ['docs/b.md'] });
    const run = (input) =>
      new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [cli, 'start', '--file', input, '--apply', '--reviewed', '--revision', 'absent'],
          { cwd, stdio: 'ignore' },
        );
        child.on('error', reject);
        child.on('exit', resolve);
      });
    expect((await Promise.all([run(file), run(other)])).sort()).toEqual([0, 1]);
    expect(readRegistry({ cwd }).state.tasks).toHaveLength(1);
  });
});
