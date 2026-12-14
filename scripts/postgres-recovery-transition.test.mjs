import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  requiredEvidence,
  reviewRollback,
  reviewTransition,
  validatePolicy,
} from './postgres-recovery-transition.mjs';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../infra/release/' + name + '.json', import.meta.url), 'utf8'));
const policy = read('postgres-recovery-transition');
const publication = read('postgres-recovery-publication');
const now = Date.parse('2026-12-14T11:00:00.000Z');
const denied = [
  'deploymentAuthorized',
  'rollbackAuthorized',
  'deletionAuthorized',
  'betaAuthorized',
];

function held(result) {
  assert.equal(result.status, 'HOLD');
  for (const key of denied) assert.equal(result[key], false);
}

function complete() {
  return {
    environment: 'staging',
    observedMainSha: 'a'.repeat(40),
    reviewedMainSha: 'a'.repeat(40),
    previousImageId: policy.previousImageId,
    candidateRef: policy.candidateRef,
    publicationReceiptSha256: policy.publicationReceiptSha256,
    previousVolumeIdentitySha256: '1'.repeat(64),
    finalVolumeIdentitySha256: '2'.repeat(64),
    rehearsalVolumeIdentitySha256: '3'.repeat(64),
    securityScanAt: '2026-12-14T10:40:01.000Z',
    securityReviewExpiresAt: '2027-01-12T00:00:00.000Z',
    maintenanceWindow: {
      start: '2026-12-14T10:50:00.000Z',
      end: '2026-12-14T12:00:00.000Z',
    },
    evidence: Object.fromEntries(requiredEvidence.map((key) => [key, 'b'.repeat(64)])),
  };
}

const review = (request) => reviewTransition(policy, publication, request, now);

test('policy binds the immutable published candidate and never authorizes deployment', () => {
  validatePolicy(policy, publication);
  for (const key of denied) {
    assert.throws(() => validatePolicy({ ...policy, [key]: true }, publication));
  }
  assert.throws(() =>
    validatePolicy({ ...policy, candidateRef: publication.packageName }, publication),
  );
  assert.throws(() => validatePolicy({ ...policy, status: 'GO' }, publication));
});

test('missing evidence blocks completeness, including private rehearsal and independent restore', () => {
  const result = review({});
  held(result);
  assert.equal(result.evidenceReferencesComplete, false);
  for (const key of requiredEvidence) {
    assert.ok(result.blockers.includes('MISSING_EVIDENCE:' + key));
  }
});

test('complete evidence references still do not establish signatures or permission', () => {
  const result = review(complete());
  held(result);
  assert.equal(result.evidenceReferencesComplete, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.signatureVerificationPerformed, false);
  assert.equal(result.liveInspectionPerformed, false);
});

test('rejects scope drift, stale security, reused volumes and out-of-window execution', () => {
  const cases = [
    [{ environment: 'production' }, 'STAGING_ONLY'],
    [{ reviewedMainSha: 'c'.repeat(40) }, 'EXACT_MAIN_REQUIRED'],
    [{ candidateRef: publication.packageName + ':latest' }, 'CANDIDATE_CHANGED'],
    [{ previousImageId: 'sha256:' + 'c'.repeat(64) }, 'PREVIOUS_IMAGE_CHANGED'],
    [{ publicationReceiptSha256: 'c'.repeat(64) }, 'PUBLICATION_RECEIPT_CHANGED'],
    [
      { finalVolumeIdentitySha256: complete().previousVolumeIdentitySha256 },
      'DISTINCT_PREVIOUS_FINAL_AND_REHEARSAL_VOLUMES_REQUIRED',
    ],
    [
      { finalVolumeIdentitySha256: complete().rehearsalVolumeIdentitySha256 },
      'DISTINCT_PREVIOUS_FINAL_AND_REHEARSAL_VOLUMES_REQUIRED',
    ],
    [{ securityScanAt: '2026-12-12T00:00:00.000Z' }, 'FRESH_SECURITY_REVIEW_REQUIRED'],
    [{ securityScanAt: '2026-12-14T12:00:00.000Z' }, 'FRESH_SECURITY_REVIEW_REQUIRED'],
    [{ securityReviewExpiresAt: '2026-12-14T11:00:00.000Z' }, 'FRESH_SECURITY_REVIEW_REQUIRED'],
    [{ maintenanceWindow: { start: 'invalid', end: 'invalid' } }, 'MAINTENANCE_WINDOW_REQUIRED'],
    [{ evidence: { ...complete().evidence, unexpected: 'a'.repeat(64) } }, 'UNKNOWN_EVIDENCE_KEY'],
  ];
  for (const [patch, reason] of cases) {
    const result = review({ ...complete(), ...patch });
    held(result);
    assert.equal(result.evidenceReferencesComplete, false);
    assert.ok(result.blockers.includes(reason), reason);
  }
});

function beforeWrites() {
  return {
    phase: 'CANDIDATE_ISOLATED',
    writeBoundary: 'NEVER_OPENED',
    writerFenceVerified: true,
    candidateStopped: true,
    previousStopped: true,
    previousVolumeIntact: true,
    previousImageVerified: true,
    rollbackPlanVerified: true,
    journalSha256: 'd'.repeat(64),
  };
}

test('pre-write rollback is review-only and requires every safety observation', () => {
  const input = beforeWrites();
  const result = reviewRollback(input);
  held(result);
  assert.equal(result.disposition, 'PRE_WRITE_ROLLBACK_REVIEW_ONLY');
  for (const key of Object.keys(input).filter((key) => input[key] === true)) {
    assert.equal(reviewRollback({ ...input, [key]: false }).disposition, 'FENCE_AND_REVIEW');
  }
  assert.equal(reviewRollback({ ...input, journalSha256: null }).disposition, 'FENCE_AND_REVIEW');
  assert.equal(
    reviewRollback({ ...input, writeBoundary: 'UNKNOWN' }).disposition,
    'FENCE_AND_REVIEW',
  );
});

test('possible application access prohibits ordinary rollback even without observed writes', () => {
  for (const patch of [{ writeBoundary: 'POSSIBLE' }, { phase: 'TRAFFIC_RELEASED' }]) {
    const result = reviewRollback({ ...beforeWrites(), ...patch });
    held(result);
    assert.equal(result.disposition, 'FORWARD_RECOVERY_OR_RECONCILIATION_REQUIRED');
  }
  assert.equal(reviewRollback({ phase: 'UNKNOWN' }).disposition, 'FENCE_AND_REVIEW');
  assert.equal(
    reviewRollback({
      phase: 'BEFORE_SWITCH',
      writeBoundary: 'NEVER_OPENED',
      previousHealthy: true,
      candidateStopped: true,
    }).disposition,
    'KEEP_PREVIOUS_RUNTIME',
  );
});
