import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const lockName = 'ovranto-agent-coordination-v1.lock';
const conflictCode = 75;
const held = new Set();

function git(cwd, args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
  });
  if (result.error || result.status !== 0)
    throw new Error('Agent lock: unable to resolve common Git directory');
  return result.stdout.trim();
}

export class RepositoryLockBusyError extends Error {
  constructor() {
    super('Agent lock: repository is busy; retry after reviewing current task state');
    this.name = 'RepositoryLockBusyError';
    this.code = 'AGENT_LOCK_BUSY';
  }
}

function lockPath(cwd) {
  if (process.platform !== 'linux')
    throw new Error('Agent lock: supported on Linux with util-linux flock only');
  const common = realpathSync(
    git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
  );
  return join(common, lockName);
}

function assertFile(path, fd) {
  const file = fstatSync(fd);
  const entry = lstatSync(path);
  if (
    !file.isFile() ||
    !entry.isFile() ||
    entry.isSymbolicLink() ||
    file.dev !== entry.dev ||
    file.ino !== entry.ino ||
    file.nlink !== 1 ||
    file.uid !== process.getuid() ||
    (file.mode & 0o077) !== 0
  )
    throw new Error('Agent lock: unsafe lock file identity or permissions');
}

// A child flock process locks the *same open file description* inherited
// as fd 3. The parent retains its descriptor for the whole synchronous
// critical section, including exceptions. Closing it releases the lock.
// Never unlink/replace the persistent file or explicitly unlock another fd.
export function withRepositoryLock(
  { cwd = process.cwd(), mode = 'exclusive', waitMs = 0 } = {},
  operation,
) {
  if (
    !['shared', 'exclusive'].includes(mode) ||
    !Number.isSafeInteger(waitMs) ||
    waitMs < 0 ||
    waitMs > 30000 ||
    typeof operation !== 'function' ||
    operation.constructor.name === 'AsyncFunction'
  )
    throw new Error('Agent lock: invalid options or non-synchronous operation');
  const path = lockPath(cwd);
  if (held.has(path)) throw new Error('Agent lock: nested acquisition is not supported');
  const fd = openSync(
    path,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    assertFile(path, fd);
    const options = [
      mode === 'shared' ? '--shared' : '--exclusive',
      '--conflict-exit-code',
      String(conflictCode),
    ];
    if (waitMs === 0) options.push('--nonblock');
    else options.push('--timeout', (waitMs / 1000).toFixed(3));
    const result = spawnSync('/usr/bin/flock', [...options, '3'], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe', fd],
      encoding: 'utf8',
      timeout: waitMs + 5000,
      env: { ...process.env, LC_ALL: 'C' },
    });
    if (result.status === conflictCode && !result.error) throw new RepositoryLockBusyError();
    if (result.error || result.status !== 0)
      throw new Error(
        'Agent lock: flock failed: ' + (result.error?.message ?? result.stderr.trim()),
      );
    assertFile(path, fd);
    held.add(path);
    let active = true;
    const run = (
      command,
      args,
      { input, timeoutMs = 300000, cwd: childCwd = cwd, env = process.env } = {},
    ) => {
      if (!active) throw new Error('Agent lock: critical section ended');
      if (
        typeof command !== 'string' ||
        !command ||
        !Array.isArray(args) ||
        !args.every((arg) => typeof arg === 'string') ||
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > 3600000
      )
        throw new Error('Agent lock: invalid subprocess options');
      // The synchronous child inherits the locked open file description.
      // If the parent dies, a surviving child that retains fd 3 keeps the lock.
      return spawnSync(command, args, {
        cwd: childCwd,
        input,
        encoding: 'utf8',
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe', fd],
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
      });
    };
    let value;
    try {
      value = operation({ run });
    } finally {
      active = false;
    }
    if (value && typeof value.then === 'function')
      throw new Error('Agent lock: asynchronous result is not supported');
    return value;
  } finally {
    held.delete(path);
    closeSync(fd);
  }
}
