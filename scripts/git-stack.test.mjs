import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { inspectStack, parseStackArgs, planConsolidation, promoteStack } from './git-stack.mjs';
import { readRegistry, registerTask, updateTask } from './agent-registry.mjs';

const repo = 'owner/ovranto';
function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-stack-'));
  const origin = join(dir, 'origin');
  const cwd = join(dir, 'local');
  const path = join(dir, 'promoted space');
  const git = (at, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  const commit = (file, value, message) => {
    writeFileSync(join(cwd, file), value);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-m', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  try {
    git(dir, 'init', '--bare', '-b', 'main', origin);
    git(dir, 'clone', origin, cwd);
    git(cwd, 'config', 'user.name', 'Test');
    git(cwd, 'config', 'user.email', 'test@example.invalid');
    const base = commit('base.txt', 'base', 'base');
    git(cwd, 'push', '-u', 'origin', 'main');
    git(cwd, 'switch', '-c', 'feat/parent');
    const parentHead = commit('parent.txt', 'parent', 'parent change');
    git(cwd, 'push', 'origin', 'feat/parent');
    git(cwd, 'switch', '-c', 'feat/child');
    const first = commit('child.txt', 'first', 'child one');
    const childHead = commit('child.txt', 'second', 'child two');
    git(cwd, 'push', 'origin', 'feat/child');
    git(cwd, 'switch', 'main');
    const parentPr = {
      number: 1,
      state: 'OPEN',
      headRefName: 'feat/parent',
      headRefOid: parentHead,
      baseRefName: 'main',
      headRepository: { nameWithOwner: repo },
    };
    const childPr = {
      number: 2,
      state: 'OPEN',
      headRefName: 'feat/child',
      headRefOid: childHead,
      baseRefName: 'feat/parent',
      headRepository: { nameWithOwner: repo },
    };
    const github = (_cwd, args) => JSON.stringify(args[2] === '1' ? parentPr : childPr);
    const mergeParent = () => {
      git(cwd, 'merge', '--squash', 'feat/parent');
      git(cwd, 'commit', '-m', 'squash parent');
      parentPr.mergeCommit = { oid: git(cwd, 'rev-parse', 'HEAD') };
      parentPr.state = 'MERGED';
      git(cwd, 'push', 'origin', 'main');
      git(cwd, 'push', 'origin', '--delete', 'feat/parent');
      childPr.baseRefName = 'main';
    };
    callback({
      cwd,
      dir,
      origin,
      path,
      git,
      commit,
      base,
      first,
      parentHead,
      childHead,
      parentPr,
      childPr,
      mergeParent,
      options: {
        cwd,
        path,
        name: 'feat/promoted',
        parent: 1,
        child: 2,
        github,
        getRepository: () => repo,
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('open parent produces child-only plan without modifying refs or files', () =>
  fixture((f) => {
    const plan = inspectStack(f.options);
    assert.equal(plan.status, 'waiting-for-parent');
    assert.deepEqual(plan.commits, [f.first, f.childHead]);
    assert.throws(() => promoteStack(f.options), /Parent must be merged/);
    assert.equal(existsSync(f.path), false);
    assert.equal(f.git(f.cwd, 'rev-parse', 'HEAD'), f.base);
  }));

test('squash parent promotion replays only child commits and preserves original branch and main', () =>
  fixture((f) => {
    f.mergeParent();
    const plan = promoteStack(f.options);
    assert.equal(plan.action, 'promotion-plan');
    assert.equal(existsSync(f.path), false);
    const result = promoteStack({
      ...f.options,
      apply: true,
      exclusive: true,
      expectedParent: plan.parentHead,
      expectedChild: plan.childHead,
      expectedBase: plan.base,
    });
    assert.equal(result.action, 'promoted-locally');
    assert.equal(f.git(f.path, 'rev-list', '--count', plan.base + '..HEAD'), '2');
    assert.equal(f.git(f.path, 'log', '--format=%s', plan.base + '..HEAD'), 'child two\nchild one');
    assert.equal(readFileSync(join(f.path, 'parent.txt'), 'utf8'), 'parent');
    assert.equal(readFileSync(join(f.path, 'child.txt'), 'utf8'), 'second');
    assert.equal(f.git(f.cwd, 'rev-parse', 'feat/child'), f.childHead);
    assert.equal(f.git(f.origin, 'rev-parse', 'feat/child'), f.childHead);
    assert.equal(f.git(f.cwd, 'rev-parse', 'main'), plan.base);
    assert.throws(() => f.git(f.origin, 'rev-parse', '--verify', 'feat/promoted'));
  }));

test('apply refuses absent exclusivity, stale reviewed SHAs or occupied worktree', () =>
  fixture((f) => {
    f.mergeParent();
    const plan = promoteStack(f.options);
    const apply = {
      ...f.options,
      apply: true,
      expectedParent: plan.parentHead,
      expectedChild: plan.childHead,
      expectedBase: plan.base,
    };
    assert.throws(() => promoteStack(apply), /exclusive/);
    assert.throws(
      () => promoteStack({ ...apply, exclusive: true, expectedChild: f.base }),
      /exact reviewed/,
    );
    assert.equal(existsSync(f.path), false);
    writeFileSync(f.path, 'keep');
    assert.throws(() => promoteStack(f.options), /Destination/);
    assert.equal(readFileSync(f.path, 'utf8'), 'keep');
  }));

test('reject unrelated, fork, closed and mismatched remote PR evidence', () =>
  fixture((f) => {
    const original = { ...f.childPr };
    for (const change of [
      { baseRefName: 'main' },
      { state: 'CLOSED' },
      { headRepository: { nameWithOwner: 'fork/ovranto' } },
      { headRefOid: f.first },
    ]) {
      Object.assign(f.childPr, original, change);
      assert.throws(() => inspectStack(f.options));
    }
    Object.assign(f.childPr, original);
    f.git(f.cwd, 'switch', 'feat/parent');
    f.parentPr.headRefOid = f.commit('other.txt', 'other', 'changed parent');
    f.git(f.cwd, 'push', 'origin', 'feat/parent');
    assert.throws(() => inspectStack(f.options), /descend/);
  }));

test('nonlinear child history requires manual review', () =>
  fixture((f) => {
    f.git(f.cwd, 'switch', 'feat/child');
    f.git(f.cwd, 'switch', '-c', 'feat/side', f.parentHead);
    f.commit('side.txt', 'side', 'side');
    f.git(f.cwd, 'switch', 'feat/child');
    f.git(f.cwd, 'merge', '--no-ff', 'feat/side', '-m', 'merge side');
    f.childPr.headRefOid = f.git(f.cwd, 'rev-parse', 'HEAD');
    f.git(f.cwd, 'push', 'origin', 'feat/child');
    assert.throws(() => inspectStack(f.options), /Nonlinear/);
  }));

test('conflicting replay preserves original and leaves new checkout for review', () =>
  fixture((f) => {
    f.mergeParent();
    f.commit('child.txt', 'conflicting main content', 'main change');
    f.git(f.cwd, 'push', 'origin', 'main');
    const plan = promoteStack(f.options);
    assert.throws(
      () =>
        promoteStack({
          ...f.options,
          apply: true,
          exclusive: true,
          expectedParent: plan.parentHead,
          expectedChild: plan.childHead,
          expectedBase: plan.base,
        }),
      /Replay failed/,
    );
    assert.equal(existsSync(f.path), true);
    assert.equal(f.git(f.path, 'rev-parse', 'CHERRY_PICK_HEAD'), f.first);
    assert.equal(f.git(f.cwd, 'rev-parse', 'feat/child'), f.childHead);
  }));

test('CLI refuses unknown mutation flags and requires distinct positive PR numbers at inspection', () => {
  assert.deepEqual(parseStackArgs(['inspect', '--parent', '1', '--child', '2']), {
    action: 'inspect',
    parent: '1',
    child: '2',
  });
  assert.throws(() => parseStackArgs(['inspect', '--parent', '0', '--child', '2']));
  assert.throws(() => parseStackArgs(['inspect', '--parent', '1', '--child', '2', '--apply']));
  assert.throws(() => inspectStack({ parent: 1, child: 1 }), /differ/);
});

function consolidationFixture(f, scopes = ['parent.txt', 'child.txt', 'third.txt']) {
  const rootPath = join(f.dir, 'root-worktree');
  f.git(f.cwd, 'worktree', 'add', rootPath, 'feat/parent');
  const initial = registerTask({
    cwd: f.cwd,
    expectedRevision: null,
    task: {
      id: 'root-task',
      owner: 'stack-agent',
      title: 'Stack root',
      scopes,
      branch: 'feat/parent',
      worktree: rootPath,
      baseSha: f.base,
      issueNumber: null,
      dependencies: [],
    },
  });
  const active = updateTask({
    cwd: f.cwd,
    expectedRevision: initial.revision,
    id: 'root-task',
    owner: 'stack-agent',
    changes: { status: 'active', headSha: f.parentHead },
  });
  const published = updateTask({
    cwd: f.cwd,
    expectedRevision: active.revision,
    id: 'root-task',
    owner: 'stack-agent',
    changes: { status: 'pr-open', prNumber: 1 },
  });
  f.childPr.isDraft = true;
  const rows = [f.parentPr, f.childPr];
  const github = (_cwd, args) =>
    JSON.stringify(
      args[1] === 'list'
        ? rows.filter((pr) => pr.state === 'OPEN')
        : rows.find((pr) => pr.number === Number(args[2])),
    );
  return {
    rootPath,
    rows,
    published,
    options: {
      cwd: f.cwd,
      taskId: 'root-task',
      owner: 'stack-agent',
      prs: [1, 2],
      github,
      getRepository: () => repo,
    },
  };
}

test.skipIf(process.platform !== 'linux')(
  'registered consolidation plan reviews a three-PR chain without mutating refs or registry',
  () =>
    fixture((f) => {
      const c = consolidationFixture(f);
      f.git(f.cwd, 'switch', '-c', 'feat/third', f.childHead);
      const tip = f.commit('third.txt', 'third', 'third change');
      f.git(f.cwd, 'push', 'origin', 'feat/third');
      f.git(f.cwd, 'switch', 'main');
      c.rows.push({
        number: 3,
        state: 'OPEN',
        isDraft: true,
        headRefName: 'feat/third',
        headRefOid: tip,
        baseRefName: 'feat/child',
        headRepository: { nameWithOwner: repo },
      });
      const refs = f.git(f.cwd, 'show-ref');
      const remote = f.git(f.origin, 'show-ref');
      const plan = planConsolidation({ ...c.options, prs: [1, 2, 3] });
      assert.equal(plan.status, 'review-required');
      assert.equal(plan.mutationAuthorized, false);
      assert.equal(plan.rootHead, f.parentHead);
      assert.equal(plan.tipHead, tip);
      assert.equal(plan.revision, c.published.revision);
      assert.deepEqual(
        plan.steps.map((s) => s.number),
        [1, 2, 3],
      );
      assert.deepEqual(plan.steps[1].commits, [f.first, f.childHead]);
      assert.deepEqual(plan.steps[2].commits, [tip]);
      assert.deepEqual(plan.paths, ['child.txt', 'parent.txt', 'third.txt']);
      assert.equal(f.git(f.cwd, 'show-ref'), refs);
      assert.equal(f.git(f.origin, 'show-ref'), remote);
      assert.deepEqual(readRegistry({ cwd: f.cwd }), c.published);
      assert.equal(f.git(c.rootPath, 'status', '--porcelain'), '');
      assert.throws(() => planConsolidation(c.options), /unlisted PR/);
    }),
);

test.skipIf(process.platform !== 'linux')(
  'consolidation rejects wrong identity, dirty root, non-draft, fork and stale remote',
  () =>
    fixture((f) => {
      const c = consolidationFixture(f);
      assert.throws(
        () => planConsolidation({ ...c.options, owner: 'other' }),
        /registered open root/,
      );
      writeFileSync(join(c.rootPath, 'keep.txt'), 'unpublished');
      assert.throws(() => planConsolidation(c.options), /must be clean/);
      rmSync(join(c.rootPath, 'keep.txt'));
      const original = { ...f.childPr };
      for (const change of [
        { isDraft: false },
        { headRepository: { nameWithOwner: 'fork/repo' } },
        { headRefOid: f.first },
        { baseRefName: 'main' },
        { state: 'CLOSED' },
      ]) {
        Object.assign(f.childPr, original, change);
        assert.throws(() => planConsolidation(c.options));
      }
      Object.assign(f.childPr, original);
      assert.deepEqual(readRegistry({ cwd: f.cwd }), c.published);
    }),
);

test.skipIf(process.platform !== 'linux')(
  'consolidation rejects separate active claims and temporary out-of-scope child changes',
  () =>
    fixture((f) => {
      const c = consolidationFixture(f);
      f.git(f.cwd, 'switch', 'feat/child');
      f.commit('outside.txt', 'outside', 'temporary out of scope');
      f.git(f.cwd, 'rm', 'outside.txt');
      f.git(f.cwd, 'commit', '-m', 'revert temporary file');
      f.childPr.headRefOid = f.git(f.cwd, 'rev-parse', 'HEAD');
      f.git(f.cwd, 'push', 'origin', 'feat/child');
      f.git(f.cwd, 'switch', 'main');
      assert.throws(() => planConsolidation(c.options), /outside registered scope/);
      registerTask({
        cwd: f.cwd,
        expectedRevision: c.published.revision,
        task: {
          id: 'other-task',
          owner: 'other-agent',
          title: 'Independent claim',
          scopes: ['other.txt'],
          branch: 'feat/child',
          worktree: join(f.dir, 'other'),
          baseSha: f.base,
          issueNumber: null,
          dependencies: [],
        },
      });
      assert.throws(() => planConsolidation(c.options), /separate active claim/);
    }),
);

test.skipIf(process.platform !== 'linux')(
  'consolidation reports main integration required instead of approving stale stack',
  () =>
    fixture((f) => {
      const c = consolidationFixture(f);
      const nextMain = f.commit('main-only.txt', 'new main', 'new main');
      f.git(f.cwd, 'push', 'origin', 'main');
      const plan = planConsolidation(c.options);
      assert.equal(plan.status, 'main-integration-required');
      assert.equal(plan.mutationAuthorized, false);
      assert.equal(plan.base, nextMain);
      assert.equal(plan.mergeBase, f.base);
    }),
);

test.skipIf(process.platform !== 'linux')(
  'consolidation rejects changed PR evidence during inspection',
  () =>
    fixture((f) => {
      const c = consolidationFixture(f);
      let reads = 0;
      const github = (cwd, args) => {
        const value = c.options.github(cwd, args);
        if (args[1] === 'view' && args[2] === '2' && ++reads === 2)
          return JSON.stringify({ ...JSON.parse(value), isDraft: false });
        return value;
      };
      assert.throws(() => planConsolidation({ ...c.options, github }), /evidence changed/);
      assert.deepEqual(readRegistry({ cwd: f.cwd }), c.published);
    }),
);

test('consolidation command accepts only explicit bounded chain inspection, never apply', () => {
  const args = [
    'consolidation-plan',
    '--task',
    'root-task',
    '--owner',
    'stack-agent',
    '--prs',
    '1,2,3',
  ];
  assert.deepEqual(parseStackArgs(args), {
    action: 'consolidation-plan',
    taskId: 'root-task',
    owner: 'stack-agent',
    prs: ['1', '2', '3'],
  });
  for (const invalid of [
    [...args, '--apply'],
    args.slice(0, -1),
    [...args.slice(0, -1), '1,1'],
    [...args.slice(0, -1), '1'],
    [...args.slice(0, -1), '1,2,3,4,5'],
  ])
    assert.throws(() => parseStackArgs(invalid));
});
