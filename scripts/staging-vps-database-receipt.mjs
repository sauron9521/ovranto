// VPS10b: database-aware receipt precheck. No host access or authorization.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validatePolicy } from './postgres-recovery-transition.mjs';
import { validateVpsReceipt, vpsReceiptDigest } from './staging-vps-lifecycle-policy.mjs';

const hex = /^[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function time(value) {
  const ms = Date.parse(value);
  assert.ok(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
}

// The context must eventually come from independent signature verification,
// reviewed evidence and a trusted under-lock runtime collector. This precheck
// does not implement any of those adapters and never authorizes a start.
export function validateDatabaseTransitionReceipt(
  policy,
  publication,
  bytes,
  context,
  now = Date.now(),
) {
  validatePolicy(policy, publication);
  assert.ok(Number.isFinite(now));
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 32768);
  assert.equal(hash(bytes), context.verifiedReceiptSha256);
  const record = validateVpsReceipt(context.vps, context.identity);
  const receipt = JSON.parse(bytes.toString('utf8'));
  exact(receipt, [
    'schemaVersion',
    'profile',
    'operationId',
    'mainSha',
    'legacyReceiptSha256',
    'machineIdSha256',
    'bootId',
    'applicationSourceSha',
    'issuedAt',
    'expiresAt',
    'phase',
    'writeBoundary',
    'previous',
    'candidate',
    'rehearsalVolumeIdentitySha256',
    'evidence',
  ]);
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.profile, 'staging-postgres-isolated-transition');
  assert.match(receipt.operationId, uuid);
  assert.match(receipt.mainSha, sha);
  assert.equal(receipt.mainSha, context.reviewedMainSha);
  assert.equal(receipt.legacyReceiptSha256, vpsReceiptDigest(context.vps));
  assert.equal(receipt.machineIdSha256, context.identity.machineIdSha256);
  assert.equal(receipt.bootId, context.identity.bootId);
  assert.equal(receipt.applicationSourceSha, record.accepted.sourceSha);
  const issued = time(receipt.issuedAt);
  const expires = time(receipt.expiresAt);
  assert.ok(time(record.acceptedAt) <= issued && issued <= now && now < expires);
  assert.ok(expires - issued <= 3600000);
  assert.equal(receipt.phase, 'CANDIDATE_ISOLATED');
  assert.equal(receipt.writeBoundary, 'NEVER_OPENED');
  exact(receipt.previous, ['containerId', 'imageId', 'configHash', 'volumeIdentitySha256']);
  exact(receipt.candidate, [
    'containerId',
    'imageRef',
    'imageId',
    'runtimeDigest',
    'runtimeConfigDigest',
    'configHash',
    'volumeIdentitySha256',
    'systemIdentifierSha256',
  ]);
  const previous = receipt.previous;
  const candidate = receipt.candidate;
  const accepted = record.accepted.containers.postgres;
  assert.equal(previous.containerId, accepted.id);
  assert.equal(previous.imageId, accepted.imageId);
  assert.equal(previous.imageId, policy.previousImageId);
  assert.equal(previous.configHash, accepted.configHash);
  assert.match(candidate.containerId, hex);
  assert.ok(!Object.values(record.accepted.containers).some((c) => c.id === candidate.containerId));
  assert.equal(candidate.imageRef, policy.candidateRef);
  assert.equal(candidate.imageId, publication.registryDigest);
  assert.equal(candidate.runtimeDigest, publication.runtimeDigest);
  assert.equal(candidate.runtimeConfigDigest, publication.runtimeConfigDigest);
  for (const value of [
    previous.volumeIdentitySha256,
    candidate.volumeIdentitySha256,
    receipt.rehearsalVolumeIdentitySha256,
    candidate.configHash,
    candidate.systemIdentifierSha256,
  ])
    assert.match(value, hex);
  assert.equal(
    new Set([
      previous.volumeIdentitySha256,
      candidate.volumeIdentitySha256,
      receipt.rehearsalVolumeIdentitySha256,
    ]).size,
    3,
  );
  assert.notEqual(candidate.configHash, previous.configHash);
  exact(receipt.evidence, [
    'publicationReceiptSha256',
    'privateCopyAcceptanceSha256',
    'independentRecoverySha256',
    'finalCopyManifestSha256',
    'barrierSha256',
    'journalSha256',
    'freshSecurityReviewSha256',
  ]);
  for (const value of Object.values(receipt.evidence)) assert.match(value, hex);
  assert.equal(receipt.evidence.publicationReceiptSha256, policy.publicationReceiptSha256);
  assert.deepEqual(receipt.evidence, context.reviewedEvidence);
  const observedAt = time(context.observed.observedAt);
  assert.ok(issued <= observedAt && observedAt <= now && now - observedAt <= 60000);
  // Exact projection comparison, not raw Docker inspect or secret config.
  assert.deepEqual(context.observed, {
    operationId: receipt.operationId,
    observedAt: context.observed.observedAt,
    previous,
    candidate,
    rehearsalVolumeIdentitySha256: receipt.rehearsalVolumeIdentitySha256,
    previousSystemIdentifierSha256: candidate.systemIdentifierSha256,
    previousStopped: true,
    candidateIsolatedHealthy: true,
    writerFenceVerified: true,
    ingressClosed: true,
    barrierPresent: true,
    writeBoundary: 'NEVER_OPENED',
  });
  const scan = time(context.securityScanAt);
  const reviewExpiry = time(context.securityReviewExpiresAt);
  assert.ok(scan <= now && now - scan <= policy.maxSecurityAgeSeconds * 1000 && now < reviewExpiry);
  return {
    status: 'HOLD',
    receiptConsistent: true,
    receiptSha256: hash(bytes),
    signatureVerificationPerformed: false,
    liveInspectionPerformed: false,
    legacyResumeAuthorized: false,
    candidateResumeAuthorized: false,
    writerReleaseAuthorized: false,
    ingressAuthorized: false,
    deploymentAuthorized: false,
  };
}
