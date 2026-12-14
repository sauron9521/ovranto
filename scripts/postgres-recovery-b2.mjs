import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hex = /^[a-f0-9]{64}$/;
const isHash = (value) => typeof value === 'string' && hex.test(value);
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const denied = Object.freeze({
  activationAuthorized: false,
  archiveChangeAuthorized: false,
  retentionDeletionAuthorized: false,
  productionAuthorized: false,
  betaAuthorized: false,
});

export const evidenceKeys = Object.freeze([
  'privateCopyAcceptance',
  'databaseTransitionAcceptance',
  'databaseAwareGuardianReceipt',
  'currentSecurityReview',
  'dedicatedPrivateRepository',
  'bucketAndPrefixScopedAccess',
  'separateRestoreCredential',
  'independentCipherKeyRecovery',
  'tlsAndRestrictedEgress',
  'repositoryCapacityAndBudget',
  'retentionAndLifecycleReview',
  'archiveFailureAndDiskPressureRehearsal',
  'independentHostRestore',
  'coordinatedPostgresRedisMediaRecovery',
  'monitoringAndAlertDelivery',
  'ownerActivationApproval',
]);

function timestamp(value) {
  if (typeof value !== 'string') return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

export function validateBackupPolicy(policy, transition) {
  assert.equal(policy.schemaVersion, 1);
  assert.equal(policy.profile, 'staging-pgbackrest-b2-planning');
  assert.equal(policy.repository, 'sauron9521/ovranto');
  assert.equal(policy.repository, transition.repository);
  assert.equal(policy.status, 'HOLD');
  assert.equal(policy.provider, 'backblaze-b2-s3');
  assert.equal(policy.candidateRef, transition.candidateRef);
  assert.equal(policy.postgresMajor, transition.postgresMajor);
  assert.equal(policy.pgbackrestVersion, '2.58.0');
  assert.equal(policy.stanza, 'ovranto-staging');
  assert.equal(policy.repositoryPath, '/ovranto/staging/postgres');
  assert.equal(policy.cipher, 'aes-256-cbc');
  assert.equal(policy.transport, 'TLS_VERIFIED');
  assert.equal(policy.archiveMode, 'SYNCHRONOUS');
  assert.equal(policy.archiveTimeoutSeconds, 300);
  assert.deepEqual(policy.backupScheduleProposal, {
    timeZone: 'UTC',
    full: 'Sun 02:00',
    differential: 'Mon-Sat 02:00',
  });
  assert.equal(policy.retention, 'HOLD_ALL');
  assert.equal(policy.automaticExpire, false);
  assert.deepEqual(policy.targets, { rpoSeconds: 3600, rtoSeconds: 14400 });
  assert.deepEqual(policy.healthThresholdProposal, {
    maxBackupAgeSeconds: 93600,
    maxProbeAgeSeconds: 900,
    maxWalReadyAgeSeconds: 600,
    minFreeBytes: 10737418240,
  });
  for (const key of Object.keys(denied)) assert.equal(policy[key], false);
}

// No credentials or real bucket names are accepted by this planner. It does
// not verify external evidence, contact storage, install config or run backup.
export function reviewBackupAdmission(policy, transition, request = {}) {
  validateBackupPolicy(policy, transition);
  const blockers = [];
  if (request.environment !== 'staging') blockers.push('STAGING_ONLY');
  if (request.candidateRef !== policy.candidateRef) blockers.push('CANDIDATE_CHANGED');
  for (const key of evidenceKeys) {
    if (!isHash(request.evidence?.[key])) blockers.push('MISSING_EVIDENCE:' + key);
  }
  if (Object.keys(request.evidence ?? {}).some((key) => !evidenceKeys.includes(key))) {
    blockers.push('UNKNOWN_EVIDENCE_KEY');
  }
  return {
    status: 'HOLD',
    evidenceReferencesComplete: blockers.length === 0,
    blockers,
    externalVerificationPerformed: false,
    ...denied,
  };
}

// Classify sanitized observations, not pgBackRest logs or raw database data.
// A green observation is not an RPO/RTO or independent restore attestation.
export function reviewArchiveHealth(policy, transition, input = {}, now = Date.now()) {
  validateBackupPolicy(policy, transition);
  assert.ok(Number.isFinite(now));
  const limits = policy.healthThresholdProposal;
  const reasons = [];
  const observed = timestamp(input.observedAt);
  const backup = timestamp(input.lastVerifiedBackupAt);
  const probe = timestamp(input.lastVerifiedArchiveProbeAt);
  const fresh = (point, age) => point <= observed && observed - point <= age * 1000;
  if (input.candidateRef !== policy.candidateRef) reasons.push('CANDIDATE_CHANGED');
  if (!(observed <= now && now - observed <= limits.maxProbeAgeSeconds * 1000)) {
    reasons.push('OBSERVATION_STALE_OR_INVALID');
  }
  if (input.repositoryCheckPassed !== true) reasons.push('REPOSITORY_CHECK_FAILED_OR_UNKNOWN');
  if (!fresh(backup, limits.maxBackupAgeSeconds)) reasons.push('BACKUP_STALE_OR_UNKNOWN');
  if (!fresh(probe, limits.maxProbeAgeSeconds)) reasons.push('WAL_PROBE_STALE_OR_UNKNOWN');
  if (!integer(input.walReadyCount) || !integer(input.oldestWalReadyAgeSeconds)) {
    reasons.push('WAL_QUEUE_UNKNOWN');
  } else if (
    (input.walReadyCount === 0 && input.oldestWalReadyAgeSeconds !== 0) ||
    input.oldestWalReadyAgeSeconds > limits.maxWalReadyAgeSeconds
  ) {
    reasons.push('WAL_QUEUE_STALE_OR_INCONSISTENT');
  }
  if (input.archiveFailuresSincePreviousObservation !== 0) {
    reasons.push('ARCHIVE_FAILURE_OR_UNKNOWN');
  }
  if (!integer(input.freeBytes) || input.freeBytes < limits.minFreeBytes) {
    reasons.push('DISK_PRESSURE_OR_UNKNOWN');
  }
  return {
    status: reasons.length === 0 ? 'OBSERVATION_HEALTHY' : 'HOLD',
    reasons,
    rpoProven: false,
    rtoProven: false,
    externalVerificationPerformed: false,
    ...denied,
  };
}

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, inputPath] = process.argv.slice(2);
  assert.equal(process.argv.length, 4);
  const policy = await json('infra/release/postgres-recovery-b2.json');
  const transition = await json('infra/release/postgres-recovery-transition.json');
  const input = await json(inputPath);
  if (mode === 'admission') {
    console.log(JSON.stringify(reviewBackupAdmission(policy, transition, input), null, 2));
  } else if (mode === 'health') {
    console.log(JSON.stringify(reviewArchiveHealth(policy, transition, input), null, 2));
  } else {
    throw new Error('Unknown backup planning operation');
  }
}
