import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBackupPolicy } from './postgres-recovery-b2.mjs';

const hex = /^[a-f0-9]{64}$/;
const wal = /^[0-9A-F]{24}$/;
const label = /^\d{8}-\d{6}F(?:_\d{8}-\d{6}D)?$/;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const integer = (value) => Number.isSafeInteger(value) && value > 0;

function timestamp(value) {
  assert.equal(typeof value, 'string');
  const ms = Date.parse(value);
  assert.ok(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
}

const checks = [
  'publicationAndRuntimeVerified',
  'sourceHostUnavailableToRestore',
  'separateReadOnlyRepositoryAccess',
  'independentCipherKeyRecovered',
  'wrongKeyRejected',
  'repositoryAndBackupChainVerified',
  'archivedWalRetrievedAndVerified',
  'exactRecoveryTargetReached',
  'systemIdentifierAndCatalogVerified',
  'migrationsAndApplicationDataVerified',
  'postTargetChangesExcluded',
  'isolatedWriteAndRestartVerified',
  'sourceAndRepositoryUnchanged',
];

export function validatePostgresRestoreReport(policy, transition, bytes, evidence, review, now) {
  validateBackupPolicy(policy, transition);
  assert.ok(Number.isFinite(now));
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 32_768);
  const report = JSON.parse(bytes.toString('utf8'));
  exact(report, [
    'schemaVersion',
    'profile',
    'candidateRef',
    'stanza',
    'repositoryIdSha256',
    'sourceMachineIdSha256',
    'restoreMachineIdSha256',
    'sourceVolumeIdentitySha256',
    'restoreVolumeIdentitySha256',
    'backup',
    'timing',
    'checks',
    'supportingEvidence',
  ]);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.profile, 'staging-pgbackrest-independent-restore');
  assert.equal(report.candidateRef, policy.candidateRef);
  assert.equal(report.stanza, policy.stanza);
  for (const key of [
    'repositoryIdSha256',
    'sourceMachineIdSha256',
    'restoreMachineIdSha256',
    'sourceVolumeIdentitySha256',
    'restoreVolumeIdentitySha256',
  ]) {
    assert.match(report[key], hex);
  }
  assert.notEqual(report.sourceMachineIdSha256, report.restoreMachineIdSha256);
  assert.notEqual(report.sourceVolumeIdentitySha256, report.restoreVolumeIdentitySha256);
  assert.equal(evidence.profile, 'vps');
  assert.equal(evidence.storage, 'INDEPENDENT_ENCRYPTED_OFF_HOST');
  assert.equal(evidence.review, 'OWNER_REVIEWED_INDEPENDENT_RESTORE');
  assert.equal(evidence.consistency, 'QUIESCED_WRITERS_REVIEWED');
  assert.equal(review.review, 'OWNER_REVIEWED_INDEPENDENT_RESTORE');
  assert.equal(evidence.reviewSha256, hash(JSON.stringify(review)));
  for (const key of ['repositoryIdSha256', 'sourceMachineIdSha256', 'restoreMachineIdSha256']) {
    assert.equal(report[key], evidence[key]);
  }
  assert.equal(review.artifacts.postgres.sha256, hash(bytes));
  assert.equal(review.artifacts.postgres.storage, 'INDEPENDENT_ENCRYPTED_OFF_HOST');
  assert.equal(review.artifacts.postgres.result, 'ISOLATED_RESTORE_REVIEWED_PASS');

  exact(report.backup, [
    'label',
    'snapshotIdSha256',
    'completedAt',
    'targetWal',
    'expectedWalSha256',
    'retrievedWalSha256',
    'datasetBytes',
  ]);
  assert.match(report.backup.label, label);
  assert.match(report.backup.snapshotIdSha256, hex);
  assert.equal(report.backup.snapshotIdSha256, evidence.snapshots.postgres.snapshotIdSha256);
  assert.equal(evidence.snapshots.postgres.result, 'DATABASE_AND_MIGRATIONS_VERIFIED');
  assert.match(report.backup.targetWal, wal);
  assert.match(report.backup.expectedWalSha256, hex);
  assert.match(report.backup.retrievedWalSha256, hex);
  assert.equal(report.backup.retrievedWalSha256, report.backup.expectedWalSha256);
  assert.ok(integer(report.backup.datasetBytes));

  exact(report.timing, [
    'recoveryPointAt',
    'outageDeclaredAt',
    'restoreStartedAt',
    'databaseReadyAt',
    'applicationVerifiedAt',
  ]);
  const point = timestamp(report.timing.recoveryPointAt);
  const outage = timestamp(report.timing.outageDeclaredAt);
  const start = timestamp(report.timing.restoreStartedAt);
  const ready = timestamp(report.timing.databaseReadyAt);
  const verified = timestamp(report.timing.applicationVerifiedAt);
  const completed = timestamp(review.drillCompletedAt);
  const reviewed = timestamp(review.reviewedAt);
  assert.ok(timestamp(report.backup.completedAt) <= point);
  assert.ok(point <= outage && outage <= start && start <= ready && ready <= verified);
  assert.ok(verified <= completed && completed <= reviewed && reviewed <= now);
  assert.ok(now - completed <= 7 * 86400000);
  assert.equal(report.timing.recoveryPointAt, review.recoveryPointAt);
  assert.equal(report.timing.recoveryPointAt, evidence.recoveryPointAt);
  assert.equal(report.timing.recoveryPointAt, evidence.snapshots.postgres.pointAt);
  assert.equal(report.timing.outageDeclaredAt, review.drillStartedAt);
  assert.equal(report.timing.applicationVerifiedAt, evidence.snapshots.postgres.verifiedAt);
  // Include provisioning and application validation, not just pgBackRest runtime.
  const rpoSeconds = Math.ceil((outage - point) / 1000);
  const rtoSeconds = Math.ceil((completed - outage) / 1000);
  assert.ok(rpoSeconds <= policy.targets.rpoSeconds);
  assert.ok(rtoSeconds <= policy.targets.rtoSeconds);

  exact(report.checks, checks);
  exact(report.supportingEvidence, checks);
  for (const key of checks) {
    assert.equal(report.checks[key], true);
    assert.match(report.supportingEvidence[key], hex);
  }
  return {
    status: 'HOLD',
    postgresReportConsistent: true,
    rpoSeconds,
    rtoSeconds,
    externalVerificationPerformed: false,
    existingVpsRecoveryGateRequired: true,
    deploymentAuthorized: false,
    activationAuthorized: false,
    betaAuthorized: false,
  };
}

async function main() {
  try {
    assert.equal(process.argv.length, 5);
    const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
    const policy = await read(
      new URL('../infra/release/postgres-recovery-b2.json', import.meta.url),
    );
    const transition = await read(
      new URL('../infra/release/postgres-recovery-transition.json', import.meta.url),
    );
    const [report, evidence, review] = process.argv.slice(2);
    const result = validatePostgresRestoreReport(
      policy,
      transition,
      await readFile(report),
      await read(evidence),
      await read(review),
      Date.now(),
    );
    console.log(JSON.stringify(result, null, 2));
  } catch {
    process.stderr.write('PostgreSQL restore evidence rejected; HOLD\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
