import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = /^sha256:[a-f0-9]{64}$/;
const hash = /^[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const id = /^[1-9][0-9]*$/;

// Evidence references are operator assertions, not proof of signature validity.
// The planning CLI never grants permission to execute a transition or rollback.
export const requiredEvidence = Object.freeze([
  'privateCopyAcceptance',
  'independentRecoveryPoint',
  'independentRestoreVerification',
  'publicationAttestationVerification',
  'databaseInventoryAndRetention',
  'freshSecurityVerification',
  'previousImageRecoveryVerification',
  'previousVolumeAndConfigRecovery',
  'writerInventoryAndFencePlan',
  'finalCopyAndVerificationPlan',
  'candidateIsolationAndHealthPlan',
  'rollbackPlanAndWriteBoundary',
  'signedTransitionReceiptVerification',
  'ownerMaintenanceApproval',
]);

const denied = Object.freeze({
  deploymentAuthorized: false,
  rollbackAuthorized: false,
  deletionAuthorized: false,
  betaAuthorized: false,
});

const isHash = (value) => typeof value === 'string' && hash.test(value);
const isSha = (value) => typeof value === 'string' && sha.test(value);
const dateMs = (value) => {
  if (typeof value !== 'string') return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
};

export function validatePolicy(policy, publication) {
  assert.equal(policy.schemaVersion, 1);
  assert.equal(policy.profile, 'staging-postgres-transition-planning');
  assert.equal(policy.repository, 'sauron9521/ovranto');
  assert.equal(publication.repository, policy.repository);
  assert.equal(policy.status, 'HOLD');
  assert.equal(policy.postgresMajor, 17);
  assert.equal(publication.packageName, 'ghcr.io/sauron9521/ovranto-postgres-recovery');
  assert.match(publication.registryDigest, digest);
  assert.equal(policy.candidateRef, publication.packageName + '@' + publication.registryDigest);
  assert.equal(policy.publicationReceiptSha256, publication.receiptSha256);
  assert.match(policy.publicationReceiptSha256, hash);
  assert.match(policy.previousImageId, digest);
  assert.notEqual(policy.previousImageId, publication.registryDigest);
  assert.equal(policy.maxSecurityAgeSeconds, 86400);
  assert.equal(policy.retention, 'HOLD_ALL');
  assert.equal(publication.retention, 'HOLD_ALL');
  assert.equal(publication.deploymentAuthorized, false);
  assert.equal(publication.deletionAuthorized, false);
  for (const key of Object.keys(denied)) assert.equal(policy[key], false);
  for (const fixture of [policy.syntheticFixture, policy.historicalSecurityPreflight]) {
    assert.match(fixture.runId, id);
    assert.match(fixture.artifactId, id);
    assert.match(fixture.artifactZipSha256, hash);
  }
}

export function reviewTransition(policy, publication, request = {}, now = Date.now()) {
  validatePolicy(policy, publication);
  assert.ok(Number.isFinite(now));
  const blockers = [];
  const expect = (condition, reason) => {
    if (!condition) blockers.push(reason);
  };
  expect(request.environment === 'staging', 'STAGING_ONLY');
  expect(
    isSha(request.observedMainSha) && request.reviewedMainSha === request.observedMainSha,
    'EXACT_MAIN_REQUIRED',
  );
  expect(request.previousImageId === policy.previousImageId, 'PREVIOUS_IMAGE_CHANGED');
  expect(request.candidateRef === policy.candidateRef, 'CANDIDATE_CHANGED');
  expect(
    request.publicationReceiptSha256 === policy.publicationReceiptSha256,
    'PUBLICATION_RECEIPT_CHANGED',
  );
  expect(
    isHash(request.previousVolumeIdentitySha256) &&
      isHash(request.finalVolumeIdentitySha256) &&
      isHash(request.rehearsalVolumeIdentitySha256) &&
      new Set([
        request.previousVolumeIdentitySha256,
        request.finalVolumeIdentitySha256,
        request.rehearsalVolumeIdentitySha256,
      ]).size === 3,
    'DISTINCT_PREVIOUS_FINAL_AND_REHEARSAL_VOLUMES_REQUIRED',
  );
  const scan = dateMs(request.securityScanAt);
  const expiry = dateMs(request.securityReviewExpiresAt);
  expect(
    scan <= now && now - scan <= policy.maxSecurityAgeSeconds * 1000 && now < expiry,
    'FRESH_SECURITY_REVIEW_REQUIRED',
  );
  const start = dateMs(request.maintenanceWindow?.start);
  const end = dateMs(request.maintenanceWindow?.end);
  expect(start <= now && now < end, 'MAINTENANCE_WINDOW_REQUIRED');
  for (const key of requiredEvidence) {
    expect(isHash(request.evidence?.[key]), 'MISSING_EVIDENCE:' + key);
  }
  expect(
    Object.keys(request.evidence ?? {}).every((key) => requiredEvidence.includes(key)),
    'UNKNOWN_EVIDENCE_KEY',
  );

  return {
    status: 'HOLD',
    evidenceReferencesComplete: blockers.length === 0,
    blockers,
    signatureVerificationPerformed: false,
    liveInspectionPerformed: false,
    ...denied,
  };
}

// A sticky write boundary is required in the externally verified operation
// journal. Once application access could have been opened, it cannot be reset
// to NEVER_OPENED just because no committed write has been observed.
export function reviewRollback(observation = {}) {
  const beforeRelease = ['WRITERS_FENCED', 'CANDIDATE_ISOLATED'].includes(observation.phase);
  let disposition = 'FENCE_AND_REVIEW';
  if (observation.phase === 'TRAFFIC_RELEASED' || observation.writeBoundary === 'POSSIBLE') {
    disposition = 'FORWARD_RECOVERY_OR_RECONCILIATION_REQUIRED';
  } else if (
    beforeRelease &&
    observation.writeBoundary === 'NEVER_OPENED' &&
    observation.writerFenceVerified === true &&
    observation.candidateStopped === true &&
    observation.previousStopped === true &&
    observation.previousVolumeIntact === true &&
    observation.previousImageVerified === true &&
    observation.rollbackPlanVerified === true &&
    isHash(observation.journalSha256)
  ) {
    disposition = 'PRE_WRITE_ROLLBACK_REVIEW_ONLY';
  } else if (
    observation.phase === 'BEFORE_SWITCH' &&
    observation.writeBoundary === 'NEVER_OPENED' &&
    observation.previousHealthy === true &&
    observation.candidateStopped === true
  ) {
    disposition = 'KEEP_PREVIOUS_RUNTIME';
  }
  return {
    status: 'HOLD',
    disposition,
    liveInspectionPerformed: false,
    ...denied,
  };
}

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, inputPath] = process.argv.slice(2);
  assert.equal(process.argv.length, 4);
  const input = await json(inputPath);
  const policy = await json('infra/release/postgres-recovery-transition.json');
  const publication = await json('infra/release/postgres-recovery-publication.json');
  validatePolicy(policy, publication);
  if (mode === 'transition') {
    console.log(JSON.stringify(reviewTransition(policy, publication, input), null, 2));
  } else if (mode === 'rollback') {
    console.log(JSON.stringify(reviewRollback(input), null, 2));
  } else {
    throw new Error('Unknown planning operation');
  }
}
