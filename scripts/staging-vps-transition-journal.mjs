// VPS10d: monotonic transition history. No live writes or rollback authority.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const hash = (value) => createHash('sha256').update(value).digest('hex');
const digest = (value) => hash(JSON.stringify(value));
const phases = Object.freeze([
  'WRITERS_FENCED',
  'FINAL_COPY_VERIFIED',
  'PREVIOUS_STOPPED',
  'CANDIDATE_ISOLATED',
  'WRITE_EXPOSURE_POSSIBLE',
  'TRAFFIC_RELEASED',
]);

export function journalBinding(receipt) {
  return {
    operationId: receipt.operationId,
    machineIdSha256: receipt.machineIdSha256,
    legacyReceiptSha256: receipt.legacyReceiptSha256,
    candidateRef: receipt.candidate.imageRef,
    previousVolumeIdentitySha256: receipt.previous.volumeIdentitySha256,
    finalVolumeIdentitySha256: receipt.candidate.volumeIdentitySha256,
    rehearsalVolumeIdentitySha256: receipt.rehearsalVolumeIdentitySha256,
    barrierSha256: receipt.evidence.barrierSha256,
  };
}

function validateBinding(binding) {
  exact(binding, [
    'operationId',
    'machineIdSha256',
    'legacyReceiptSha256',
    'candidateRef',
    'previousVolumeIdentitySha256',
    'finalVolumeIdentitySha256',
    'rehearsalVolumeIdentitySha256',
    'barrierSha256',
  ]);
  assert.match(binding.operationId, uuid);
  assert.match(
    binding.candidateRef,
    /^ghcr[.]io\/sauron9521\/ovranto-postgres-recovery@sha256:[a-f0-9]{64}$/,
  );
  for (const key of Object.keys(binding).filter((key) => key.endsWith('Sha256')))
    assert.match(binding[key], hex);
  assert.equal(
    new Set([
      binding.previousVolumeIdentitySha256,
      binding.finalVolumeIdentitySha256,
      binding.rehearsalVolumeIdentitySha256,
    ]).size,
    3,
  );
}

function timestamp(value) {
  const ms = Date.parse(value);
  assert.ok(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
}

// expectedCheckpointSha256 must be obtained independently from the current
// durable checkpoint, never calculated from the file being reviewed.
export function validateTransitionJournal(
  bytes,
  binding,
  expectedCheckpointSha256,
  now = Date.now(),
) {
  validateBinding(binding);
  assert.ok(Number.isFinite(now));
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 32768);
  assert.match(expectedCheckpointSha256, hex);
  assert.equal(hash(bytes), expectedCheckpointSha256);
  const journal = JSON.parse(bytes.toString('utf8'));
  exact(journal, ['schemaVersion', 'profile', 'binding', 'entries']);
  assert.equal(journal.schemaVersion, 1);
  assert.equal(journal.profile, 'staging-postgres-transition-journal');
  assert.deepEqual(journal.binding, binding);
  assert.ok(
    Array.isArray(journal.entries) &&
      journal.entries.length > 0 &&
      journal.entries.length <= phases.length + 1,
  );
  let previous = digest(journal.binding);
  let lastAt = -Infinity;
  let boundary = 'NEVER_OPENED';
  let phase;
  let finalCopyManifestSha256 = null;
  for (const [index, entry] of journal.entries.entries()) {
    exact(entry, [
      'sequence',
      'phase',
      'writeBoundary',
      'recordedAt',
      'previousSha256',
      'evidenceSha256',
    ]);
    assert.equal(entry.sequence, index + 1);
    assert.equal(entry.previousSha256, previous);
    assert.match(entry.evidenceSha256, hex);
    const at = timestamp(entry.recordedAt);
    assert.ok(lastAt <= at && at <= now);
    lastAt = at;
    if (entry.phase === 'INTERRUPTED') {
      assert.equal(index, journal.entries.length - 1);
    } else {
      assert.equal(entry.phase, phases[index]);
      assert.ok(index < phases.length);
      if (entry.phase === 'WRITE_EXPOSURE_POSSIBLE' || entry.phase === 'TRAFFIC_RELEASED')
        boundary = 'POSSIBLE';
    }
    if (entry.phase === 'FINAL_COPY_VERIFIED') finalCopyManifestSha256 = entry.evidenceSha256;
    assert.equal(entry.writeBoundary, boundary);
    phase = entry.phase;
    previous = digest(entry);
  }
  return {
    status: 'HOLD',
    phase,
    writeBoundary: boundary,
    checkpointSha256: expectedCheckpointSha256,
    tipSha256: previous,
    sequence: journal.entries.length,
    recordedAt: journal.entries.at(-1).recordedAt,
    finalCopyManifestSha256,
    rollbackDisposition:
      boundary === 'POSSIBLE' ? 'FORWARD_RECOVERY_OR_RECONCILIATION_REQUIRED' : 'FENCE_AND_REVIEW',
    rollbackAuthorized: false,
    writerReleaseAuthorized: false,
  };
}

// Produces proposed bytes only. A future executor must persist them, fsync
// the file and directory, independently advance the checkpoint, and verify
// both before opening any writer. An interrupted publication remains HOLD.
export function proposeJournalAppend(bytes, binding, checkpoint, event, now = Date.now()) {
  exact(event, ['phase', 'recordedAt', 'evidenceSha256']);
  if (bytes !== null)
    assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 32768);
  const journal =
    bytes === null
      ? { schemaVersion: 1, profile: 'staging-postgres-transition-journal', binding, entries: [] }
      : JSON.parse(bytes.toString('utf8'));
  let previous = digest(binding);
  let boundary = 'NEVER_OPENED';
  if (bytes === null) {
    assert.equal(checkpoint, null);
    validateBinding(binding);
  } else {
    const current = validateTransitionJournal(bytes, binding, checkpoint, now);
    assert.notEqual(current.phase, 'INTERRUPTED');
    previous = current.tipSha256;
    boundary = current.writeBoundary;
  }
  if (event.phase === 'WRITE_EXPOSURE_POSSIBLE') boundary = 'POSSIBLE';
  journal.entries.push({
    sequence: journal.entries.length + 1,
    phase: event.phase,
    writeBoundary: boundary,
    recordedAt: event.recordedAt,
    previousSha256: previous,
    evidenceSha256: event.evidenceSha256,
  });
  const proposed = Buffer.from(JSON.stringify(journal));
  const result = validateTransitionJournal(proposed, binding, hash(proposed), now);
  return { bytes: proposed, ...result, persisted: false };
}
