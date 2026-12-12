// VPS05a: validate operator-reviewed independent recovery evidence.
// Never perform a backup, restore, upload, retention deletion or deployment.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateRecoveryReview } from './staging-home-recovery-gate.mjs';
import { validateVpsReceipt, vpsReceiptDigest } from './staging-vps-lifecycle-policy.mjs';

const hex = /^[a-f0-9]{64}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const timestamp = (value) => {
  const parsed = Date.parse(value);
  assert.ok(Number.isFinite(parsed) && new Date(parsed).toISOString() === value);
  return parsed;
};

// The reports are redacted evidence, never credentials or backup archives.
// An independent operator must verify these claims against the real hosts
// and repository; matching hashes alone do not prove independent storage.
export function validateVpsRecoveryEvidence(
  evidence,
  vps,
  identity,
  review,
  reports,
  now = Date.now(),
) {
  const record = validateVpsReceipt(vps, identity);
  const result = validateRecoveryReview(
    review,
    record.request,
    {
      postgres: reports.postgres,
      redis: reports.redis,
      media: reports.media,
    },
    now,
  );
  exact(reports, ['postgres', 'redis', 'media', 'privateInputs']);
  exact(evidence, [
    'schemaVersion',
    'profile',
    'receiptSha256',
    'reviewSha256',
    'sourceMachineIdSha256',
    'restoreMachineIdSha256',
    'repositoryIdSha256',
    'storage',
    'recoveryPointAt',
    'snapshots',
    'consistency',
    'privateInputs',
    'review',
  ]);
  assert.equal(evidence.schemaVersion, 1);
  assert.equal(evidence.profile, 'vps');
  assert.equal(evidence.receiptSha256, vpsReceiptDigest(vps));
  assert.equal(evidence.reviewSha256, hash(JSON.stringify(review)));
  assert.equal(evidence.sourceMachineIdSha256, identity.machineIdSha256);
  assert.match(evidence.restoreMachineIdSha256, hex);
  assert.notEqual(evidence.restoreMachineIdSha256, evidence.sourceMachineIdSha256);
  assert.match(evidence.repositoryIdSha256, hex);
  assert.equal(evidence.storage, 'INDEPENDENT_ENCRYPTED_OFF_HOST');
  assert.equal(evidence.recoveryPointAt, review.recoveryPointAt);
  assert.ok(timestamp(record.acceptedAt) <= timestamp(review.recoveryPointAt));
  assert.equal(evidence.consistency, 'QUIESCED_WRITERS_REVIEWED');
  assert.equal(evidence.review, 'OWNER_REVIEWED_INDEPENDENT_RESTORE');
  exact(evidence.snapshots, ['postgres', 'redis', 'media']);
  for (const name of ['postgres', 'redis', 'media']) {
    const snapshot = evidence.snapshots[name];
    exact(snapshot, ['snapshotIdSha256', 'pointAt', 'verifiedAt', 'result']);
    assert.match(snapshot.snapshotIdSha256, hex);
    assert.equal(snapshot.pointAt, review.recoveryPointAt);
    const verified = timestamp(snapshot.verifiedAt);
    assert.ok(
      timestamp(review.drillStartedAt) <= verified &&
        verified <= timestamp(review.drillCompletedAt),
    );
    assert.equal(
      snapshot.result,
      {
        postgres: 'DATABASE_AND_MIGRATIONS_VERIFIED',
        redis: 'AOF_TTL_AND_SECURITY_STATE_VERIFIED',
        media: 'REFERENCES_HASHES_AND_TOMBSTONES_VERIFIED',
      }[name],
    );
  }
  const inputs = evidence.privateInputs;
  exact(inputs, ['reportSha256', 'result', 'storage']);
  assert.equal(inputs.storage, 'INDEPENDENT_ENCRYPTED_OFF_HOST');
  assert.equal(inputs.result, 'SEPARATE_KEY_AND_PRIVATE_INPUT_RECOVERY_REVIEWED');
  assert.ok(
    Buffer.isBuffer(reports.privateInputs) &&
      reports.privateInputs.length > 0 &&
      reports.privateInputs.length <= 4 * 1024 * 1024,
  );
  assert.equal(inputs.reportSha256, hash(reports.privateInputs));
  return {
    profile: 'vps',
    reviewedAt: result.reviewedAt,
    recoveryPointAt: review.recoveryPointAt,
    operatorReviewed: true,
    automatedRestoreProven: false,
    deploymentAuthorized: false,
    ingressAuthorized: false,
  };
}
