import { guardedExecFileSync as execFileSync, withGitGuard } from './agent-git-guard.mjs';
import { randomUUID } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWorktrees } from './git-hygiene.mjs';

const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function git(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  });
}

function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function inventory(cwd) {
  return parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain', '-z']));
}

export function inspectWorktrees(cwd = process.cwd()) {
  const current = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  return inventory(cwd).map((tree, index) => ({
    ...tree,
    status:
      index === 0
        ? 'primary'
        : tree.path === current
          ? 'current'
          : tree.locked
            ? 'locked'
            : tree.prunable && !exists(tree.path)
              ? 'missing-review'
              : tree.prunable
                ? 'prunable-review'
                : 'existing-review',
  }));
}

function adminDirectory(common, path) {
  const registry = join(common, 'worktrees');
  const matches = readdirSync(registry, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(registry, entry.name))
    .filter((dir) => {
      const pointer = join(dir, 'gitdir');
      if (!exists(pointer) || !lstatSync(pointer).isFile()) return false;
      const target = readFileSync(pointer, 'utf8').replace(/\r?\n$/, '');
      return resolve(dir, target) === join(path, '.git');
    });
  if (matches.length !== 1) throw new Error('Cannot uniquely resolve worktree metadata');
  return matches[0];
}

function recoveryOids(admin, sha) {
  const result = new Set([sha]);
  const log = join(admin, 'logs', 'HEAD');
  if (exists(log)) {
    for (const line of readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
      for (const oid of line.split(' ', 2)) {
        if (!oidPattern.test(oid)) throw new Error('Invalid worktree reflog object ID');
        if (!/^0+$/.test(oid)) result.add(oid);
      }
    }
  }
  return [...result];
}

export function removeWorktree({ cwd = process.cwd(), path, sha, exclusive = false }) {
  if (
    !exclusive ||
    !path ||
    !isAbsolute(path) ||
    /[\r\n]/.test(path) ||
    !oidPattern.test(sha ?? '')
  )
    throw new Error('Removal requires exclusive access, an absolute path and full HEAD SHA');
  const selected = resolve(path);
  const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  const trees = inspectWorktrees(cwd);
  const tree = trees.find((entry) => entry.path === selected);
  if (
    !tree ||
    !['missing-review', 'existing-review'].includes(tree.status) ||
    tree.head !== sha ||
    tree.branch === 'main'
  )
    throw new Error('Worktree is protected, unregistered or HEAD changed');
  const missing = tree.status === 'missing-review';
  const admin = adminDirectory(common, selected);
  if (git(cwd, ['--git-dir=' + admin, 'rev-parse', '--verify', 'HEAD']).trim() !== sha)
    throw new Error('Worktree metadata HEAD changed');
  if (missing) {
    // An absent checkout may still hold staged changes in its private index.
    if (!exists(join(admin, 'index'))) throw new Error('Missing index requires manual recovery');
    git(cwd, [
      '--git-dir=' + admin,
      '--work-tree=' + cwd,
      'diff',
      '--cached',
      '--quiet',
      'HEAD',
      '--',
    ]);
  } else {
    if (!lstatSync(selected).isDirectory()) throw new Error('Unexpected worktree path type');
    if (git(selected, ['rev-parse', '--show-toplevel']).trim() !== selected)
      throw new Error('Worktree path does not identify the expected checkout');
    if (
      git(selected, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored']).length
    )
      throw new Error('Worktree contains tracked, untracked or ignored changes/files');
  }
  for (const marker of [
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'rebase-merge',
    'rebase-apply',
    'sequencer',
    'BISECT_START',
    'index.lock',
  ]) {
    if (exists(join(admin, marker)))
      throw new Error('Worktree has an operation in progress: ' + marker);
  }
  const id = randomUUID();
  const archive = join(common, 'ovranto-worktree-recovery', id);
  const prefix = 'refs/ovranto/worktrees/' + id;
  const oids = recoveryOids(admin, sha);
  // Preserve all reflog endpoints and the selected HEAD before removing metadata.
  for (const oid of oids) git(cwd, ['cat-file', '-e', oid + '^{commit}']);
  mkdirSync(dirname(archive), { recursive: true, mode: 0o700 });
  mkdirSync(archive, { mode: 0o700 });
  cpSync(admin, join(archive, 'metadata'), { recursive: true, errorOnExist: true, force: false });
  writeFileSync(
    join(archive, 'manifest.json'),
    JSON.stringify({ path: selected, sha, branch: tree.branch, missing, prefix, oids }, null, 2) +
      '\n',
    { flag: 'wx', mode: 0o600 },
  );
  git(
    cwd,
    ['update-ref', '--stdin'],
    [
      'start',
      ...oids.map((oid) => 'create ' + prefix + '/' + oid + ' ' + oid),
      'prepare',
      'commit',
      '',
    ].join('\n'),
  );
  const fresh = inspectWorktrees(cwd).find((entry) => entry.path === selected);
  if (!fresh || fresh.head !== sha || fresh.status !== tree.status || fresh.branch !== tree.branch)
    throw new Error('Worktree changed after backup; retained recovery data at ' + archive);
  if (missing && exists(selected)) throw new Error('Missing worktree reappeared; retained backup');
  if (
    !missing &&
    git(selected, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored']).length
  )
    throw new Error('Worktree changed after backup; retained backup');
  // No --force, global prune, direct metadata removal or branch deletion.
  git(cwd, ['worktree', 'remove', selected]);
  return { path: selected, sha, archive, prefix, action: 'removed' };
}

export function parseWorktreeArgs(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--json'))
    return { action: 'list', json: args.length === 1 };
  const [action, ...flags] = args;
  if (action !== 'remove') throw new Error('Expected remove or --json');
  const values = new Map();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (values.has(flag) || !['--apply', '--exclusive', '--path', '--sha'].includes(flag))
      throw new Error('Invalid or duplicate flag: ' + flag);
    if (flag === '--apply' || flag === '--exclusive') values.set(flag, true);
    else {
      if (!flags[i + 1] || flags[i + 1].startsWith('-')) throw new Error('Missing flag value');
      values.set(flag, flags[++i]);
    }
  }
  if (
    !values.has('--apply') ||
    !values.has('--exclusive') ||
    !isAbsolute(values.get('--path') ?? '') ||
    !oidPattern.test(values.get('--sha') ?? '')
  )
    throw new Error('Use remove --apply --exclusive --path ABSOLUTE_PATH --sha FULL_OID');
  return { action, exclusive: true, path: values.get('--path'), sha: values.get('--sha') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseWorktreeArgs(process.argv.slice(2));
    if (options.action === 'remove')
      console.log(
        JSON.stringify(
          withGitGuard({ action: 'maintenance' }, () => removeWorktree(options)),
          null,
          2,
        ),
      );
    else {
      const trees = inspectWorktrees();
      if (options.json) console.log(JSON.stringify(trees, null, 2));
      else console.table(trees);
    }
  } catch (error) {
    console.error('Worktree operation failed:', error.message);
    process.exitCode = 1;
  }
}
