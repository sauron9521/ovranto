import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'vitest';
import { validatePostgresRestoreReport } from './postgres-recovery-restore-evidence.mjs';

const json = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const policy = await json('../infra/release/postgres-recovery-b2.json');
const transition = await json('../infra/release/postgres-recovery-transition.json');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const now = Date.parse('2026-12-14T14:00:00.000Z');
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

function fixture() {
  const report = {
    schemaVersion: 1,
    profile: 'staging-pgbackrest-independent-restore',
    candidateRef: policy.candidateRef,
    stanza: policy.stanza,
    repositoryIdSha256: 'a'.repeat(64),
    sourceMachineIdSha256: 'b'.repeat(64),
    restoreMachineIdSha256: 'c'.repeat(64),
    sourceVolumeIdentitySha256: 'd'.repeat(64),
    restoreVolumeIdentitySha256: 'e'.repeat(64),
    backup: {
      label: '20261213-020000F_20261214-020000D',
      snapshotIdSha256: 'f'.repeat(64),
      completedAt: '2026-12-14T02:10:00.000Z',
      targetWal: '000000010000000000000001',
      expectedWalSha256: '1'.repeat(64),
      retrievedWalSha256: '1'.repeat(64),
      datasetBytes: 64 * 1024 ** 2,
    },
    timing: {
      recoveryPointAt: '2026-12-14T10:30:00.000Z',
      outageDeclaredAt: '2026-12-14T11:00:00.000Z',
      restoreStartedAt: '2026-12-14T11:15:00.000Z',
      databaseReadyAt: '2026-12-14T11:45:00.000Z',
      applicationVerifiedAt: '2026-12-14T12:00:00.000Z',
    },
    checks: Object.fromEntries(checks.map((key) => [key, true])),
    supportingEvidence: Object.fromEntries(checks.map((key) => [key, '2'.repeat(64)])),
  };
  const review = {
    review: 'OWNER_REVIEWED_INDEPENDENT_RESTORE',
    recoveryPointAt: report.timing.recoveryPointAt,
    drillStartedAt: report.timing.outageDeclaredAt,
    drillCompletedAt: '2026-12-14T12:30:00.000Z',
    reviewedAt: '2026-12-14T13:00:00.000Z',
    artifacts: {
      postgres: {
        sha256: '',
        storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
        result: 'ISOLATED_RESTORE_REVIEWED_PASS',
      },
    },
  };
  const evidence = {
    profile: 'vps',
    storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
    review: 'OWNER_REVIEWED_INDEPENDENT_RESTORE',
    consistency: 'QUIESCED_WRITERS_REVIEWED',
    repositoryIdSha256: report.repositoryIdSha256,
    sourceMachineIdSha256: report.sourceMachineIdSha256,
    restoreMachineIdSha256: report.restoreMachineIdSha256,
    recoveryPointAt: review.recoveryPointAt,
    snapshots: {
      postgres: {
        snapshotIdSha256: report.backup.snapshotIdSha256,
        result: 'DATABASE_AND_MIGRATIONS_VERIFIED',
        pointAt: review.recoveryPointAt,
        verifiedAt: report.timing.applicationVerifiedAt,
      },
    },
  };
  return { report, review, evidence };
}

function verify(f, bind = true, at = now) {
  const bytes = Buffer.from(JSON.stringify(f.report));
  if (bind) {
    f.review.artifacts.postgres.sha256 = hash(bytes);
    f.evidence.reviewSha256 = hash(JSON.stringify(f.review));
  }
  return validatePostgresRestoreReport(policy, transition, bytes, f.evidence, f.review, at);
}

test('consistent PostgreSQL report measures end-to-end timing but never grants activation', () => {
  const result = verify(fixture());
  assert.deepEqual(result, {
    status: 'HOLD',
    postgresReportConsistent: true,
    rpoSeconds: 1800,
    rtoSeconds: 5400,
    externalVerificationPerformed: false,
    existingVpsRecoveryGateRequired: true,
    deploymentAuthorized: false,
    activationAuthorized: false,
    betaAuthorized: false,
  });
});

test('rejects identity drift, same host or volume, tampering and mismatched WAL', () => {
  for (const mutate of [
    (f) => (f.report.candidateRef = 'latest'),
    (f) => (f.report.stanza = 'production'),
    (f) => (f.report.restoreMachineIdSha256 = f.report.sourceMachineIdSha256),
    (f) => (f.report.restoreVolumeIdentitySha256 = f.report.sourceVolumeIdentitySha256),
    (f) => (f.evidence.repositoryIdSha256 = '3'.repeat(64)),
    (f) => (f.evidence.snapshots.postgres.snapshotIdSha256 = '3'.repeat(64)),
    (f) => (f.report.backup.retrievedWalSha256 = '3'.repeat(64)),
    (f) => (f.report.backup.targetWal = 'bad'),
    (f) => (f.report.backup.datasetBytes = 0),
    (f) => (f.report.extra = 'unexpected'),
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => verify(f));
  }
  const f = fixture();
  verify(f);
  f.report.backup.datasetBytes++;
  assert.throws(() => verify(f, false));
});

test('rejects any missing check or supporting evidence even with matching report hashes', () => {
  for (const key of checks) {
    const f = fixture();
    f.report.checks[key] = false;
    assert.throws(() => verify(f));
    const missing = fixture();
    delete missing.report.supportingEvidence[key];
    assert.throws(() => verify(missing));
  }
});

test('rejects RPO/RTO violations, future evidence and mismatched recovery point', () => {
  const rpo = fixture();
  rpo.report.timing.recoveryPointAt = '2026-12-14T09:00:00.000Z';
  rpo.review.recoveryPointAt = rpo.report.timing.recoveryPointAt;
  rpo.evidence.recoveryPointAt = rpo.report.timing.recoveryPointAt;
  rpo.evidence.snapshots.postgres.pointAt = rpo.report.timing.recoveryPointAt;
  assert.throws(() => verify(rpo));
  const rto = fixture();
  rto.review.drillCompletedAt = '2026-12-14T15:00:01.000Z';
  rto.review.reviewedAt = '2026-12-14T15:01:00.000Z';
  assert.throws(() => verify(rto, true, Date.parse('2026-12-14T16:00:00.000Z')));
  const mismatch = fixture();
  mismatch.evidence.recoveryPointAt = '2026-12-14T10:31:00.000Z';
  assert.throws(() => verify(mismatch));
  assert.throws(() => verify(fixture(), true, Date.parse('2026-12-22T14:00:00.000Z')));
  assert.throws(() => verify(fixture(), true, Date.parse('2026-12-14T12:00:00.000Z')));
});
