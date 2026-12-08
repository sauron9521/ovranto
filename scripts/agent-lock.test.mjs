import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepositoryLockBusyError, withRepositoryLock } from './agent-lock.mjs';

const modulePath = fileURLToPath(new URL('./agent-lock.mjs', import.meta.url));
let dir, cwd, linked, file;
const children = new Set();
function git(args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ovranto-agent-lock-'));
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
  linked = join(dir, 'linked');
  git(['worktree', 'add', '--detach', linked, 'HEAD']);
  file = join(cwd, '.git', 'ovranto-agent-coordination-v1.lock');
});
afterEach(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
  }
  children.clear();
  rmSync(dir, { recursive: true, force: true });
});

async function hold(mode) {
  const source = `import { withRepositoryLock } from ${JSON.stringify(modulePath)};
    withRepositoryLock(${JSON.stringify({ cwd: linked, mode })}, () => {
      process.stdout.write('locked\\n');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
    });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  await new Promise((resolve, reject) => {
    let buffer = '';
    const timeout = setTimeout(() => reject(new Error('child did not acquire lock')), 3000);
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error('child exited ' + code));
    });
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.includes('locked\n')) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  return child;
}

describe.skipIf(process.platform !== 'linux')('AGT04 cooperative repository lock', () => {
  it('retains one stable private inode and does not mutate refs or checkout files', () => {
    const refs = git(['show-ref']);
    expect(withRepositoryLock({ cwd }, () => 42)).toBe(42);
    const first = statSync(file);
    expect(first.mode & 0o777).toBe(0o600);
    expect(withRepositoryLock({ cwd: linked }, () => 'ok')).toBe('ok');
    expect(statSync(file).ino).toBe(first.ino);
    expect(git(['show-ref'])).toBe(refs);
    expect(git(['status', '--porcelain'])).toBe('');
  });
  it('blocks competing exclusive and shared operations across worktrees', async () => {
    await hold('exclusive');
    for (const mode of ['exclusive', 'shared']) {
      let called = false;
      expect(() =>
        withRepositoryLock({ cwd, mode }, () => {
          called = true;
        }),
      ).toThrow(RepositoryLockBusyError);
      expect(called).toBe(false);
    }
  });
  it('permits simultaneous shared holders but blocks an exclusive holder', async () => {
    await hold('shared');
    expect(withRepositoryLock({ cwd, mode: 'shared' }, () => 1)).toBe(1);
    expect(() => withRepositoryLock({ cwd }, () => 1)).toThrow(RepositoryLockBusyError);
  });
  it('honors bounded wait on contention', async () => {
    await hold('exclusive');
    const before = performance.now();
    expect(() => withRepositoryLock({ cwd, waitMs: 120 }, () => 1)).toThrow(
      RepositoryLockBusyError,
    );
    expect(performance.now() - before).toBeGreaterThanOrEqual(100);
  });
  it('releases after abrupt holder death without deleting the lock file', async () => {
    const child = await hold('exclusive');
    const inode = statSync(file).ino;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    expect(withRepositoryLock({ cwd }, () => 'recovered')).toBe('recovered');
    expect(statSync(file).ino).toBe(inode);
  });
  it('keeps an inherited lock while a direct subprocess survives parent death', async () => {
    const marker = join(dir, 'worker.pid');
    const worker = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, String(process.pid));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);`;
    const source = `import { withRepositoryLock } from ${JSON.stringify(modulePath)};
      withRepositoryLock(${JSON.stringify({ cwd: linked })}, ({ run }) =>
        run(process.execPath, ['-e', ${JSON.stringify(worker)}]));`;
    const parent = spawn(process.execPath, ['--input-type=module', '-e', source], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(parent);
    let pid;
    try {
      const deadline = Date.now() + 2500;
      while (!existsSync(marker) && Date.now() < deadline) await delay(10);
      expect(existsSync(marker)).toBe(true);
      pid = Number(readFileSync(marker, 'utf8'));
      const exited = once(parent, 'exit');
      parent.kill('SIGKILL');
      await exited;
      expect(() => withRepositoryLock({ cwd }, () => 1)).toThrow(RepositoryLockBusyError);
      process.kill(pid, 'SIGKILL');
      pid = undefined;
      expect(withRepositoryLock({ cwd, waitMs: 2000 }, () => 1)).toBe(1);
    } finally {
      if (pid) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
    }
  });
  it('invalidates the synchronous runner after leaving the critical section', () => {
    const runner = withRepositoryLock({ cwd }, ({ run }) => {
      expect(run('git', ['rev-parse', 'HEAD']).stdout.trim()).toBe(git(['rev-parse', 'HEAD']));
      return run;
    });
    expect(() => runner('git', ['status'])).toThrow(/ended/);
  });
  it('releases when an operation throws and rejects nested acquisition', () => {
    expect(() =>
      withRepositoryLock({ cwd }, () => {
        expect(() => withRepositoryLock({ cwd: linked }, () => 1)).toThrow(/nested/);
        throw new Error('operation failure');
      }),
    ).toThrow('operation failure');
    expect(withRepositoryLock({ cwd }, () => 1)).toBe(1);
  });
  it('rejects unsafe symbolic links and permissive lock files', () => {
    const target = join(dir, 'target');
    writeFileSync(target, 'unchanged');
    symlinkSync(target, file);
    expect(() => withRepositoryLock({ cwd }, () => 1)).toThrow();
    expect(readFileSync(target, 'utf8')).toBe('unchanged');
    rmSync(file);
    writeFileSync(file, '');
    chmodSync(file, 0o666);
    expect(() => withRepositoryLock({ cwd }, () => 1)).toThrow(/unsafe/);
  });
  it('rejects invalid options without creating the file', () => {
    for (const options of [{ mode: 'other' }, { waitMs: -1 }, { waitMs: 30001 }])
      expect(() => withRepositoryLock({ cwd, ...options }, () => 1)).toThrow(/invalid/);
    expect(() => withRepositoryLock({ cwd }, async () => 1)).toThrow(/synchronous/);
    expect(existsSync(file)).toBe(false);
  });
  it('does not serialize separate Git repositories', async () => {
    await hold('exclusive');
    const other = join(dir, 'other');
    execFileSync('git', ['init', '-q', '-b', 'main', other]);
    expect(withRepositoryLock({ cwd: other }, () => 1)).toBe(1);
  });
});
