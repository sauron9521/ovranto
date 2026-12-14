import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBackupPolicy } from './postgres-recovery-b2.mjs';

const allowedTypes = ['full', 'diff'];
const labelPattern = /^\d{8}-\d{6}F(?:_\d{8}-\d{6}D)?$/;
const seconds = (n) => Number.isSafeInteger(n) && n > 0;

export function scheduledType(now) {
  const date = new Date(now);
  assert.ok(Number.isFinite(date.getTime()));
  return date.getUTCDay() === 0 ? 'full' : 'diff';
}

export function backupCommandPlan(policy, transition, type, now) {
  validateBackupPolicy(policy, transition);
  assert.ok(allowedTypes.includes(type));
  assert.equal(type, scheduledType(now), 'Unexpected UTC backup day');
  const common = [
    '--config=/etc/ovranto/pgbackrest/staging.conf',
    '--stanza=ovranto-staging',
    '--repo=1',
    '--log-level-console=off',
    '--log-level-file=off',
  ];
  return {
    executable: 'pgbackrest',
    version: ['version'],
    info: [...common, '--output=json', 'info'],
    backup: [...common, '--type=' + type, '--no-expire-auto', 'backup'],
    activationAuthorized: false,
  };
}

// This examines synthetic/reviewed info metadata, not backup contents.
// The execution environment and actual source/repository identity must be
// independently bound to the admitted staging runtime before activation.
export function readBackupInventory(info, stanzaName) {
  assert.ok(Array.isArray(info) && info.length === 1);
  const stanza = info[0];
  assert.equal(stanza.name, stanzaName);
  assert.equal(stanza.status?.code, 0);
  assert.ok(Array.isArray(stanza.repo) && stanza.repo.length === 1);
  assert.equal(stanza.repo[0].key, 1);
  assert.equal(stanza.repo[0].status?.code, 0);
  assert.equal(stanza.repo[0].cipher, 'aes-256-cbc');
  assert.ok(Array.isArray(stanza.backup));
  const entries = new Map();
  for (const backup of stanza.backup) {
    assert.match(backup.label, labelPattern);
    assert.ok(!entries.has(backup.label));
    assert.equal(backup.error, false);
    assert.ok(allowedTypes.includes(backup.type));
    assert.equal(backup.type, backup.label.endsWith('F') ? 'full' : 'diff');
    assert.equal(backup.database?.['repo-key'], 1);
    assert.ok(seconds(backup.timestamp?.start) && seconds(backup.timestamp?.stop));
    assert.ok(backup.timestamp.start <= backup.timestamp.stop);
    entries.set(backup.label, backup);
  }
  return entries;
}

export function verifyBackupResult(before, after, type, startedAt, finishedAt) {
  assert.ok(allowedTypes.includes(type));
  assert.ok(seconds(startedAt) && seconds(finishedAt) && startedAt <= finishedAt);
  for (const [label, backup] of before) {
    assert.deepEqual(after.get(label), backup, 'Prior backup metadata changed or disappeared');
  }
  const added = [...after.values()].filter((backup) => !before.has(backup.label));
  assert.equal(added.length, 1, 'Expected exactly one new backup');
  const backup = added[0];
  assert.equal(backup.type, type, 'Unexpected backup type');
  assert.ok(backup.timestamp.start >= startedAt && backup.timestamp.stop <= finishedAt);
  if (type === 'diff') {
    const fullLabel = backup.label.split('_')[0];
    const full = before.get(fullLabel);
    assert.equal(full?.type, 'full', 'Differential base was not present before backup');
    assert.equal(full.database?.id, backup.database?.id, 'Differential base cluster changed');
  }
  return {
    metadataVerified: true,
    type,
    completedAt: new Date(backup.timestamp.stop * 1000).toISOString(),
    independentRestoreProven: false,
    activationAuthorized: false,
  };
}

// Synthetic adapter only. No live command adapter is provided in this change.
// The caller holds the shared lock for the whole sequence.
export async function rehearseScheduledBackup(policy, transition, type, now, adapter) {
  const plan = backupCommandPlan(policy, transition, type, now);
  assert.equal(await adapter.version(plan.version), 'pgBackRest ' + policy.pgbackrestVersion);
  const before = readBackupInventory(await adapter.info(plan.info), policy.stanza);
  if (type === 'diff') {
    assert.ok([...before.values()].some((backup) => backup.type === 'full'));
  }
  const startedAt = Math.floor(adapter.clock() / 1000);
  assert.equal(await adapter.backup(plan.backup), 0);
  const after = readBackupInventory(await adapter.info(plan.info), policy.stanza);
  const finishedAt = Math.floor(adapter.clock() / 1000);
  return verifyBackupResult(before, after, type, startedAt, finishedAt);
}

async function main() {
  try {
    assert.equal(process.argv.length, 3);
    const json = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
    const policy = await json('../infra/release/postgres-recovery-b2.json');
    const transition = await json('../infra/release/postgres-recovery-transition.json');
    backupCommandPlan(policy, transition, process.argv[2], Date.now());
    // Deliberate hard stop. Neither installing a timer nor editing a private
    // input file grants permission. A later reviewed PR must implement the
    // actual runtime-bound activation and command adapter.
    process.stderr.write('HOLD: staging pgBackRest scheduler is not activated\n');
    process.exitCode = 1;
  } catch {
    process.stderr.write('Staging pgBackRest scheduler rejected its input\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
