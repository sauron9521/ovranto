import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
import { test } from 'vitest';
import { parseChildArgs, runStackChild } from './agent-stack-child.mjs';
import { parseConsolidationArgs, runStackConsolidation } from './agent-stack-consolidation.mjs';
import { inspectTaskConflicts } from './agent-conflicts.mjs';
import { withGitGuard } from './agent-git-guard.mjs';
import { readRegistry, registerTask, updateTask } from './agent-registry.mjs';

const repo = 'owner/ovranto';
const linux = test.skipIf(process.platform !== 'linux');
function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-stack-child-'));
  const origin = join(dir, 'origin'),
    cwd = join(dir, 'main'),
    rootPath = join(dir, 'root'),
    path = join(dir, 'child');
  const git = (at, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  const commit = (at, file, content) => {
    writeFileSync(join(at, file), content);
    git(at, 'add', file);
    git(at, 'commit', '-m', 'change ' + file);
    return git(at, 'rev-parse', 'HEAD');
  };
  try {
    git(dir, 'init', '--bare', '-b', 'main', origin);
    git(dir, 'clone', origin, cwd);
    git(cwd, 'config', 'user.name', 'Test');
    git(cwd, 'config', 'user.email', 'test@example.invalid');
    mkdirSync(join(cwd, 'module'));
    const base = commit(cwd, 'module/base.txt', 'base');
    git(cwd, 'push', '-u', 'origin', 'main');
    git(cwd, 'worktree', 'add', '-b', 'feat/root', rootPath, base);
    const rootHead = commit(rootPath, 'module/root.txt', 'root');
    git(rootPath, 'push', 'origin', 'feat/root');
    const rootPr = {
      number: 1,
      state: 'OPEN',
      isDraft: true,
      headRefName: 'feat/root',
      headRefOid: rootHead,
      headRepository: { nameWithOwner: repo },
      baseRefName: 'main',
      url: 'https://github.com/owner/ovranto/pull/1',
    };
    const rows = [rootPr];
    const registered = registerTask({
      cwd,
      expectedRevision: null,
      task: {
        id: 'root-task',
        owner: 'stack-agent',
        title: 'Root',
        scopes: ['module'],
        branch: 'feat/root',
        worktree: rootPath,
        baseSha: base,
        issueNumber: 1,
        dependencies: [],
      },
    });
    const active = updateTask({
      cwd,
      expectedRevision: registered.revision,
      id: 'root-task',
      owner: 'stack-agent',
      changes: { status: 'active', headSha: rootHead },
    });
    const published = updateTask({
      cwd,
      expectedRevision: active.revision,
      id: 'root-task',
      owner: 'stack-agent',
      changes: { status: 'pr-open', prNumber: 1 },
    });
    const bodyFile = join(dir, 'body.md');
    writeFileSync(bodyFile, 'Test draft description');
    const hookDir = join(dir, 'hooks'),
      log = join(dir, 'hook-log');
    mkdirSync(hookDir);
    writeFileSync(join(hookDir, 'pre-push'), '#!/bin/sh\nprintf "push\\n" >> "' + log + '"\n');
    chmodSync(join(hookDir, 'pre-push'), 0o755);
    git(cwd, 'config', 'core.hooksPath', hookDir);
    let failCreation = false;
    const github = (_at, args) => {
      const flag = (key) => args[args.indexOf(key) + 1];
      if (args[1] === 'view') return JSON.stringify(rows.find((r) => r.number === Number(args[2])));
      if (args[1] === 'list')
        return JSON.stringify(
          rows.filter(
            (r) =>
              (!args.includes('--head') || r.headRefName === flag('--head')) &&
              (flag('--state') === 'all' || r.state === 'OPEN'),
          ),
        );
      if (args[1] === 'create') {
        assert.ok(args.includes('--draft'));
        assert.equal(flag('--base'), 'feat/root');
        assert.equal(flag('--head'), 'feat/child');
        if (failCreation) throw new Error('simulated create failure');
        rows.push({
          number: 2,
          state: 'OPEN',
          isDraft: true,
          headRefName: 'feat/child',
          headRefOid: git(origin, 'rev-parse', 'refs/heads/feat/child'),
          headRepository: { nameWithOwner: repo },
          baseRefName: 'feat/root',
          url: 'https://github.com/owner/ovranto/pull/2',
        });
        return rows.at(-1).url;
      }
      throw new Error('unexpected gh request');
    };
    const common = {
      parentId: 'root-task',
      owner: 'stack-agent',
      id: 'child-task',
      parentHead: rootHead,
    };
    const reserve = { ...common, action: 'reserve', branch: 'feat/child', path, title: 'Child' };
    const start = { ...common, action: 'start' };
    const publish = (head) => ({ ...common, action: 'publish', head, title: 'Child', bodyFile });
    const run = (args, options = {}) =>
      runStackChild(args, { cwd, github, getRepository: () => repo, ...options });
    const apply = (args, options = {}) => {
      const plan = run(args, options);
      return run({ ...args, apply: true, reviewed: true, revision: plan.revision }, options);
    };
    callback({
      dir,
      cwd,
      origin,
      rootPath,
      path,
      base,
      rootHead,
      rootPr,
      rows,
      published,
      git,
      commit,
      common,
      reserve,
      start,
      publish,
      run,
      apply,
      log,
      github,
      failCreate: (value) => {
        failCreation = value;
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

linux(
  'reserves, isolates and publishes a draft while ordinary guards stay closed',
  () =>
    fixture((f) => {
      const before = f.git(f.cwd, 'show-ref');
      const plan = f.run(f.reserve);
      assert.equal(plan.action, 'reserve-plan');
      assert.equal(f.git(f.cwd, 'show-ref'), before);
      assert.equal(existsSync(f.path), false);
      const reserved = f.apply(f.reserve);
      assert.equal(reserved.child.status, 'planned');
      assert.deepEqual(reserved.child.scopes, ['module']);
      assert.deepEqual(reserved.child.dependencies, ['root-task']);
      assert.equal(reserved.child.baseSha, f.rootHead);
      for (const task of readRegistry({ cwd: f.cwd }).state.tasks)
        assert.equal(inspectTaskConflicts({ cwd: f.cwd, proposal: task }).status, 'blocked');
      assert.throws(
        () =>
          withGitGuard(
            {
              cwd: f.cwd,
              action: 'start',
              name: 'feat/child',
              path: f.path,
              identity: { id: 'child-task', owner: 'stack-agent' },
            },
            () => {},
          ),
        /registered task conflict/,
      );
      const started = f.apply(f.start);
      assert.equal(started.child.status, 'active');
      assert.equal(f.git(f.path, 'rev-parse', 'HEAD'), f.rootHead);
      const head = f.commit(f.path, 'module/child.txt', 'child');
      const published = f.apply(f.publish(head), { cwd: f.path });
      assert.equal(published.child.status, 'pr-open');
      assert.equal(published.child.prNumber, 2);
      assert.equal(published.child.headSha, head);
      assert.equal(f.rows[1].isDraft, true);
      assert.equal(f.rows[1].baseRefName, 'feat/root');
      assert.equal(f.git(f.rootPath, 'rev-parse', 'HEAD'), f.rootHead);
      assert.equal(f.git(f.cwd, 'rev-parse', 'main'), f.base);
      assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
      assert.equal(f.apply(f.publish(head)).action, 'already-published');
      assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
    }),
  // Real Git fixture: reserve/start/publish and exact-head retry under parallel CI load.
  15_000,
);

linux('fails closed on stale reviewed revision, wrong identity and non-draft root', () =>
  fixture((f) => {
    const plan = f.run(f.reserve);
    assert.throws(() => f.run({ ...f.reserve, owner: 'other' }), /owned open root/);
    assert.throws(
      () => f.run({ ...f.reserve, apply: true, reviewed: true, revision: 'a'.repeat(40) }),
      /revision changed/,
    );
    f.rootPr.isDraft = false;
    assert.throws(
      () => f.run({ ...f.reserve, apply: true, reviewed: true, revision: plan.revision }),
      /open draft PR/,
    );
    f.rootPr.isDraft = true;
    f.rows.push({ ...f.rootPr, number: 3, headRefName: 'feat/other', baseRefName: 'feat/root' });
    assert.throws(() => f.run(f.reserve), /unreviewed open PR/);
    assert.equal(readRegistry({ cwd: f.cwd }).revision, f.published.revision);
  }),
);

linux('refuses other claims, path overlap and a second child', () =>
  fixture((f) => {
    assert.throws(
      () => f.run({ ...f.reserve, path: join(f.rootPath, 'nested') }),
      /registered conflict|overlaps/,
    );
    f.apply(f.reserve);
    assert.throws(
      () =>
        f.run({
          ...f.reserve,
          id: 'child-two',
          branch: 'feat/child-two',
          path: join(f.dir, 'two'),
        }),
      /only one child/,
    );
    const snap = readRegistry({ cwd: f.cwd });
    registerTask({
      cwd: f.cwd,
      expectedRevision: snap.revision,
      task: {
        id: 'external',
        owner: 'other-agent',
        title: 'Other',
        scopes: ['module/other.txt'],
        branch: 'feat/other',
        worktree: join(f.dir, 'other'),
        baseSha: f.base,
        issueNumber: null,
        dependencies: [],
      },
    });
    assert.throws(() => f.run(f.start), /registered conflict/);
    assert.equal(existsSync(f.path), false);
  }),
);

linux('recovers exact planned checkout after interrupted worktree creation', () =>
  fixture((f) => {
    f.apply(f.reserve);
    f.git(f.cwd, 'worktree', 'add', '-b', 'feat/child', f.path, f.rootHead);
    writeFileSync(join(f.path, 'keep.txt'), 'preserve');
    assert.throws(() => f.run(f.start), /dirty/);
    rmSync(join(f.path, 'keep.txt'));
    assert.equal(f.run(f.start).recover, true);
    assert.equal(f.apply(f.start).child.headSha, f.rootHead);
  }),
);

linux('rejects temporary out-of-scope child changes even if reverted', () =>
  fixture((f) => {
    f.apply(f.reserve);
    f.apply(f.start);
    f.commit(f.path, 'outside.txt', 'outside');
    f.git(f.path, 'rm', 'outside.txt');
    f.git(f.path, 'commit', '-m', 'revert');
    const head = f.commit(f.path, 'module/child.txt', 'valid');
    assert.throws(() => f.run(f.publish(head)), /outside registered scope/);
    assert.throws(() => f.git(f.origin, 'rev-parse', '--verify', 'refs/heads/feat/child'));
  }),
);

linux(
  'retains reservation after push and retries exact draft publication without repeated push',
  () =>
    fixture((f) => {
      f.apply(f.reserve);
      f.apply(f.start);
      const head = f.commit(f.path, 'module/child.txt', 'child');
      f.failCreate(true);
      assert.throws(() => f.apply(f.publish(head)), /simulated create failure/);
      const child = readRegistry({ cwd: f.cwd }).state.tasks.find((t) => t.id === 'child-task');
      assert.equal(child.status, 'active');
      assert.equal(child.prNumber, null);
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/feat/child'), head);
      assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
      f.failCreate(false);
      assert.equal(f.apply(f.publish(head)).child.prNumber, 2);
      assert.equal(readFileSync(f.log, 'utf8'), 'push\n');
      const later = f.commit(f.path, 'module/child.txt', 'later');
      assert.throws(() => f.run(f.publish(later)), /unreviewed open PR|update is not supported/);
    }),
  // Real Git fixture: failed publication and exact-head retry under parallel CI load.
  15_000,
);

test('strict CLI requires exact hashes and reviewed apply', () => {
  const common = [
    '--parent',
    'root-task',
    '--owner',
    'stack-agent',
    '--id',
    'child-task',
    '--parent-head',
    'a'.repeat(40),
  ];
  assert.equal(parseChildArgs(['start', ...common]).action, 'start');
  assert.throws(() => parseChildArgs(['start', ...common, '--apply']), /reviewed/);
  assert.throws(
    () => parseChildArgs(['start', ...common, '--revision', 'a'.repeat(40)]),
    /reviewed/,
  );
  assert.throws(() => parseChildArgs(['start', ...common, '--force']), /unknown/);
  assert.throws(() => parseChildArgs(['publish', ...common]), /exact child head/);
});

function publishedPair(f) {
  f.apply(f.reserve);
  f.apply(f.start);
  const childHead = f.commit(f.path, 'module/child.txt', 'child');
  f.apply(f.publish(childHead));
  let synchronize = true,
    autoMerge = false,
    failAfterClose = false,
    closeCalls = 0;
  const github = (cwd, argv) => {
    if (synchronize) {
      f.rootPr.headRefOid = f.git(f.origin, 'rev-parse', 'refs/heads/feat/root');
      if (autoMerge && f.rootPr.headRefOid !== f.rootHead && f.rows[1].state === 'OPEN') {
        f.rows[1].state = 'MERGED';
        f.rows[1].mergeCommit = { oid: f.rootPr.headRefOid };
      }
    }
    if (argv[1] === 'close') {
      assert.equal(argv[2], '2');
      assert.ok(!argv.includes('--delete-branch'));
      assert.match(argv[argv.indexOf('--comment') + 1], /Superseded by root PR #1 at [a-f0-9]{40}/);
      closeCalls++;
      f.rows[1].state = 'CLOSED';
      if (failAfterClose) throw Error('simulated interruption after close');
      return '';
    }
    return f.github(cwd, argv);
  };
  const common = {
    rootId: 'root-task',
    childId: 'child-task',
    owner: 'stack-agent',
    rootHead: f.rootHead,
    childHead,
    main: f.base,
  };
  const run = (args) =>
    runStackConsolidation(
      { ...common, ...args },
      { cwd: f.cwd, github, getRepository: () => repo },
    );
  const apply = (args) => {
    const plan = run(args);
    return run({ ...args, apply: true, reviewed: true, revision: plan.revision });
  };
  return {
    common,
    childHead,
    run,
    apply,
    setSync: (v) => {
      synchronize = v;
    },
    setAutoMerge: (v) => {
      autoMerge = v;
    },
    setFailAfterClose: (v) => {
      failAfterClose = v;
    },
    closeCalls: () => closeCalls,
  };
}

linux(
  'AGT13 fast-forwards, publishes and atomically retires only the exact child',
  () =>
    fixture((f) => {
      const p = publishedPair(f);
      const prior = readRegistry({ cwd: f.cwd });
      const snapshot = registerTask({
        cwd: f.cwd,
        expectedRevision: prior.revision,
        task: {
          id: 'independent-task',
          owner: 'other-agent',
          title: 'Independent work',
          scopes: ['another-module'],
          branch: 'feat/independent',
          worktree: join(f.dir, 'independent'),
          baseSha: f.base,
          issueNumber: null,
          dependencies: [],
        },
      });
      const refs = f.git(f.cwd, 'show-ref');
      const plan = p.run({ action: 'prepare' });
      assert.equal(plan.mutationAuthorized, false);
      assert.equal(f.git(f.cwd, 'show-ref'), refs);
      assert.deepEqual(readRegistry({ cwd: f.cwd }), snapshot);
      assert.equal(p.apply({ action: 'prepare' }).combinedHead, p.childHead);
      assert.equal(f.git(f.rootPath, 'rev-parse', 'HEAD'), p.childHead);
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/feat/root'), f.rootHead);
      assert.equal(p.apply({ action: 'prepare' }).combinedHead, p.childHead);
      const publish = { action: 'publish', combinedHead: p.childHead };
      const reconcile = { ...publish, action: 'reconcile' };
      assert.throws(() => p.run(reconcile), /has not been published/);
      assert.equal(p.apply(publish).action, 'published-combined');
      assert.equal(p.apply(publish).action, 'published-combined');
      assert.equal(readFileSync(f.log, 'utf8'), 'push\npush\n');
      assert.deepEqual(readRegistry({ cwd: f.cwd }), snapshot);
      assert.equal(f.rows[1].state, 'OPEN');
      f.rootPr.isDraft = false;
      assert.throws(() => p.run(reconcile), /root PR must remain exact open draft/);
      f.rootPr.isDraft = true;
      const plan2 = p.run(reconcile);
      assert.equal(plan2.mutationAuthorized, false);
      assert.equal(p.closeCalls(), 0);
      const done = p.apply(reconcile);
      assert.equal(done.action, 'reconciled');
      assert.equal(done.generation, snapshot.state.generation + 1);
      const next = readRegistry({ cwd: f.cwd });
      const root = next.state.tasks.find((t) => t.id === 'root-task'),
        child = next.state.tasks.find((t) => t.id === 'child-task');
      assert.equal(root.headSha, p.childHead);
      assert.equal(root.prNumber, 1);
      assert.equal(root.status, 'pr-open');
      assert.equal(child.headSha, p.childHead);
      assert.equal(child.prNumber, 2);
      assert.equal(child.status, 'cancelled');
      assert.deepEqual(
        next.state.tasks.find((t) => t.id === 'independent-task'),
        snapshot.state.tasks.find((t) => t.id === 'independent-task'),
      );
      const dependent = {
        ...snapshot.state.tasks.find((t) => t.id === 'independent-task'),
        id: 'dependent-task',
        branch: 'feat/dependent',
        worktree: join(f.dir, 'dependent'),
        scopes: ['different-module'],
        dependencies: ['child-task'],
      };
      assert.ok(
        inspectTaskConflicts({ cwd: f.cwd, proposal: dependent }).conflicts.some(
          (c) => c.code === 'dependency-cancelled' && c.taskId === 'child-task',
        ),
      );

      assert.equal(f.rootPr.isDraft, true);
      assert.equal(f.rows[1].state, 'CLOSED');
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/feat/child'), p.childHead);
      assert.equal(f.git(f.path, 'rev-parse', 'HEAD'), p.childHead);
      assert.equal(f.git(f.cwd, 'rev-parse', 'main'), f.base);
      assert.equal(
        inspectTaskConflicts({ cwd: f.cwd, proposal: root }).status,
        'no-registered-conflict',
      );
      assert.throws(() => p.run(reconcile), /exact registered published pair/);
    }),
  30000,
);

linux(
  'AGT13 integrates disjoint main and reconciles after another main advance',
  () =>
    fixture((f) => {
      const p = publishedPair(f);
      const main = f.commit(f.cwd, 'unrelated.txt', 'new main');
      f.git(f.cwd, 'push', 'origin', 'main');
      const result = p.apply({ action: 'prepare', main });
      assert.equal(
        f.git(f.rootPath, 'show', '-s', '--format=%P', 'HEAD'),
        p.childHead + ' ' + main,
      );
      assert.equal(readFileSync(join(f.rootPath, 'module/child.txt'), 'utf8'), 'child');
      assert.equal(readFileSync(join(f.rootPath, 'unrelated.txt'), 'utf8'), 'new main');
      p.apply({ action: 'publish', main, combinedHead: result.combinedHead });
      const latest = f.commit(f.cwd, 'later.txt', 'later main');
      f.git(f.cwd, 'push', 'origin', 'main');
      const done = p.apply({ action: 'reconcile', main, combinedHead: result.combinedHead });
      assert.equal(done.live, latest);
      assert.match(done.next, /integrate current main/);
      assert.equal(f.git(f.origin, 'rev-parse', 'main'), latest);
    }),
  30000,
);

linux(
  'AGT13 fails closed on overlapping main, dirty worktrees, stale revision and unrelated claims',
  () =>
    fixture((f) => {
      const p = publishedPair(f);
      const snapshot = readRegistry({ cwd: f.cwd });
      assert.throws(
        () => p.run({ action: 'prepare', owner: 'other' }),
        /exact registered published pair/,
      );
      assert.throws(
        () => p.run({ action: 'prepare', apply: true, reviewed: true, revision: 'a'.repeat(40) }),
        /revision changed/,
      );
      writeFileSync(join(f.path, 'keep.txt'), 'uncommitted');
      assert.throws(() => p.run({ action: 'prepare' }), /worktree dirty/);
      rmSync(join(f.path, 'keep.txt'));
      const main = f.commit(f.cwd, 'module/child.txt', 'different');
      f.git(f.cwd, 'push', 'origin', 'main');
      assert.throws(() => p.run({ action: 'prepare' }), /reviewed main/);
      assert.throws(() => p.run({ action: 'prepare', main }), /overlapping main and stack/);
      assert.equal(f.git(f.rootPath, 'rev-parse', 'HEAD'), f.rootHead);
      registerTask({
        cwd: f.cwd,
        expectedRevision: snapshot.revision,
        task: {
          id: 'external',
          owner: 'other-agent',
          title: 'Other',
          scopes: ['module/other.txt'],
          branch: 'feat/other',
          worktree: join(f.dir, 'other'),
          baseSha: main,
          issueNumber: null,
          dependencies: [],
        },
      });
      assert.throws(() => p.run({ action: 'prepare', main }), /registered conflict/);
    }),
  30000,
);

linux(
  'AGT13 rejects tampered combined tree even when parents and scope match',
  () =>
    fixture((f) => {
      const p = publishedPair(f);
      const main = f.commit(f.cwd, 'unrelated.txt', 'new main');
      f.git(f.cwd, 'push', 'origin', 'main');
      p.apply({ action: 'prepare', main });
      writeFileSync(join(f.rootPath, 'module/child.txt'), 'discarded child');
      f.git(f.rootPath, 'add', 'module/child.txt');
      f.git(f.rootPath, 'commit', '--amend', '--no-edit');
      const tampered = f.git(f.rootPath, 'rev-parse', 'HEAD');
      assert.throws(
        () => p.run({ action: 'publish', main, combinedHead: tampered }),
        /combined tree or parent history/,
      );
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/feat/root'), f.rootHead);
    }),
  30000,
);

linux(
  'AGT13 retains claims after push lag and interrupted child close, then reconciles exact evidence',
  () =>
    fixture((f) => {
      const p = publishedPair(f);
      const snapshot = readRegistry({ cwd: f.cwd });
      p.apply({ action: 'prepare' });
      const publish = { action: 'publish', combinedHead: p.childHead };
      const reconcile = { ...publish, action: 'reconcile' };
      p.setSync(false);
      assert.throws(() => p.apply(publish), /root PR must remain exact open draft/);
      assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/feat/root'), p.childHead);
      assert.deepEqual(readRegistry({ cwd: f.cwd }), snapshot);
      p.setSync(true);
      p.apply(publish);
      assert.equal(readFileSync(f.log, 'utf8'), 'push\npush\n');
      p.setFailAfterClose(true);
      assert.throws(() => p.apply(reconcile), /simulated interruption after close/);
      assert.equal(f.rows[1].state, 'CLOSED');
      assert.deepEqual(readRegistry({ cwd: f.cwd }), snapshot);
      p.setFailAfterClose(false);
      assert.equal(p.apply(reconcile).action, 'reconciled');
      assert.equal(p.closeCalls(), 1);
    }),
  30000,
);

linux(
  'AGT13 recognizes exact automatically merged child evidence without closing or deleting it',
  () =>
    fixture((f) => {
      const p = publishedPair(f);
      p.apply({ action: 'prepare' });
      p.setAutoMerge(true);
      p.apply({ action: 'publish', combinedHead: p.childHead });
      assert.equal(f.rows[1].state, 'MERGED');
      f.rows[1].mergeCommit = { oid: 'f'.repeat(40) };
      assert.throws(
        () => p.run({ action: 'reconcile', combinedHead: p.childHead }),
        /cannot verify ancestry|terminal evidence/,
      );
      f.rows[1].mergeCommit = { oid: p.childHead };
      assert.equal(
        p.apply({ action: 'reconcile', combinedHead: p.childHead }).childStatus,
        'cancelled',
      );
      assert.equal(p.closeCalls(), 0);
    }),
  30000,
);

test('AGT13 CLI requires explicit reviewed exact heads and no force flags', () => {
  const common = [
    '--root',
    'root-task',
    '--child',
    'child-task',
    '--owner',
    'stack-agent',
    '--root-head',
    'a'.repeat(40),
    '--child-head',
    'b'.repeat(40),
    '--main',
    'c'.repeat(40),
  ];
  assert.equal(parseConsolidationArgs(['prepare', ...common]).action, 'prepare');
  assert.throws(() => parseConsolidationArgs(['publish', ...common]), /combined head/);
  assert.throws(() => parseConsolidationArgs(['prepare', ...common, '--apply']), /reviewed/);
  assert.throws(() => parseConsolidationArgs(['prepare', ...common, '--force']), /unknown/);
});
