import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  backupCommandPlan,
  readBackupInventory,
  rehearseScheduledBackup,
  scheduledType,
  verifyBackupResult,
} from './postgres-recovery-backup-scheduler.mjs';

const json = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const policy = await json('../infra/release/postgres-recovery-b2.json');
const transition = await json('../infra/release/postgres-recovery-transition.json');
const sunday = Date.parse('2026-12-13T02:00:00Z');
const monday = Date.parse('2026-12-14T02:00:00Z');
const started = monday / 1000;
const full = {
  label: '20261213-020000F',
  type: 'full',
  error: false,
  database: { id: 1, 'repo-key': 1 },
  timestamp: { start: sunday / 1000, stop: sunday / 1000 + 20 },
};
const diff = {
  label: '20261213-020000F_20261214-020000D',
  type: 'diff',
  error: false,
  database: { id: 1, 'repo-key': 1 },
  timestamp: { start: started, stop: started + 20 },
};
const inventory = (backup) => [
  {
    name: policy.stanza,
    status: { code: 0 },
    repo: [{ key: 1, status: { code: 0 }, cipher: 'aes-256-cbc' }],
    backup,
  },
];

test('chooses UTC schedule and fixed non-expiring command plan', () => {
  assert.equal(scheduledType(sunday), 'full');
  for (let day = 0; day < 6; day++) {
    assert.equal(scheduledType(monday + day * 86400000), 'diff');
  }
  const plan = backupCommandPlan(policy, transition, 'diff', monday);
  assert.deepEqual(plan.backup.slice(-3), ['--type=diff', '--no-expire-auto', 'backup']);
  assert.equal(plan.activationAuthorized, false);
  assert.throws(() => backupCommandPlan(policy, transition, 'full', monday));
  assert.throws(() => backupCommandPlan(policy, transition, 'expire', monday));
  assert.throws(() => backupCommandPlan(policy, transition, 'diff', NaN));
});

test('rejects wrong stanza, repository, encryption, errors and duplicate backup labels', () => {
  for (const patch of [
    { name: 'production' },
    { status: { code: 1 } },
    { repo: [{ key: 2, status: { code: 0 }, cipher: 'aes-256-cbc' }] },
    { repo: [{ key: 1, status: { code: 0 }, cipher: 'none' }] },
    { backup: [{ ...full, error: true }] },
    { backup: [full, full] },
  ]) {
    assert.throws(() =>
      readBackupInventory([{ ...inventory([full])[0], ...patch }], policy.stanza),
    );
  }
});

test('requires one new requested backup and preserves existing metadata', () => {
  const before = readBackupInventory(inventory([full]), policy.stanza);
  const after = readBackupInventory(inventory([full, diff]), policy.stanza);
  assert.deepEqual(verifyBackupResult(before, after, 'diff', started, started + 30), {
    metadataVerified: true,
    type: 'diff',
    completedAt: new Date((started + 20) * 1000).toISOString(),
    independentRestoreProven: false,
    activationAuthorized: false,
  });
  for (const entries of [
    [full],
    [diff],
    [full, { ...diff, database: { id: 2, 'repo-key': 1 } }],
    [full, { ...diff, timestamp: { start: started - 1, stop: started + 20 } }],
    [full, { ...diff, timestamp: { start: started, stop: started + 31 } }],
  ]) {
    assert.throws(() =>
      verifyBackupResult(
        before,
        readBackupInventory(inventory(entries), policy.stanza),
        'diff',
        started,
        started + 30,
      ),
    );
  }
});

function adapter(before, after, exitCode = 0) {
  const calls = [];
  return {
    calls,
    version: async () => {
      calls.push('version');
      return 'pgBackRest 2.58.0';
    },
    info: async () => {
      calls.push('info');
      return inventory(calls.includes('backup') ? after : before);
    },
    backup: async (args) => {
      assert.ok(args.includes('--no-expire-auto'));
      calls.push('backup');
      return exitCode;
    },
    clock: () => (calls.includes('backup') ? monday + 30000 : monday),
  };
}

test('rehearses the fixed sequence and blocks failed commands or missing full base', async () => {
  const success = adapter([full], [full, diff]);
  const result = await rehearseScheduledBackup(policy, transition, 'diff', monday, success);
  assert.equal(result.metadataVerified, true);
  assert.deepEqual(success.calls, ['version', 'info', 'backup', 'info']);
  const missing = adapter([], [diff]);
  await assert.rejects(rehearseScheduledBackup(policy, transition, 'diff', monday, missing));
  assert.deepEqual(missing.calls, ['version', 'info']);
  const failed = adapter([full], [full, diff], 2);
  await assert.rejects(rehearseScheduledBackup(policy, transition, 'diff', monday, failed));
  assert.deepEqual(failed.calls, ['version', 'info', 'backup']);
});

test('the shared flock excludes a second execution and returns a failure code', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ovranto-backup-lock-'));
  try {
    const lock = join(root, 'backup.lock');
    const run = spawnSync(
      'flock',
      ['--nonblock', lock, 'flock', '--nonblock', '--conflict-exit-code', '75', lock, 'true'],
      { timeout: 5000 },
    );
    assert.equal(run.status, 75);
    const released = spawnSync('flock', ['--nonblock', lock, 'true'], { timeout: 5000 });
    assert.equal(released.status, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('timers are opt-in, UTC, non-persistent and share the same lock and runner', async () => {
  const base = '../ops/backup/ovranto-staging-pgbackrest-';
  const read = async (name) => readFile(new URL(base + name, import.meta.url), 'utf8');
  const service = await read('backup@.service');
  assert.match(service, /User=ovranto-backup/);
  assert.match(service, /flock --nonblock --conflict-exit-code 75/);
  assert.ok(service.includes('/var/lib/ovranto-pgbackrest-scheduler/backup.lock'));
  assert.match(service, /KillMode=control-group/);
  assert.match(service, /TimeoutStartSec=2h/);
  assert.match(service, /ProtectSystem=strict/);
  assert.doesNotMatch(service, /docker|EnvironmentFile=|ExecStartPost=/);
  for (const [type, days] of [
    ['full', 'Sun'],
    ['diff', 'Mon..Sat'],
  ]) {
    const timer = await read(type + '.timer');
    assert.ok(timer.includes('OnCalendar=' + days + ' *-*-* 02:00:00 UTC'));
    assert.match(timer, /Persistent=false/);
    assert.ok(timer.includes('Unit=ovranto-staging-pgbackrest-backup@' + type + '.service'));
  }
});

test('CLI deliberately refuses every scheduled execution in HOLD', () => {
  const type = scheduledType(Date.now());
  const runner = new URL('./postgres-recovery-backup-scheduler.mjs', import.meta.url);
  const result = spawnSync(process.execPath, [runner.pathname, type], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /HOLD: staging pgBackRest scheduler is not activated/);
});
