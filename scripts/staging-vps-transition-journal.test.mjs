import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'vitest';
import {
  proposeJournalAppend,
  validateTransitionJournal,
} from './staging-vps-transition-journal.mjs';

const hex = (n) => n.toString(16).padStart(2, '0').repeat(32);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const now = Date.parse('2026-12-14T17:00:00.000Z');
const binding = {
  operationId: '00000000-0000-4000-8000-000000000002',
  machineIdSha256: hex(1),
  legacyReceiptSha256: hex(2),
  candidateRef: 'ghcr.io/sauron9521/ovranto-postgres-recovery@sha256:' + hex(3),
  previousVolumeIdentitySha256: hex(4),
  finalVolumeIdentitySha256: hex(5),
  rehearsalVolumeIdentitySha256: hex(6),
  barrierSha256: hex(7),
};
const phases = [
  'WRITERS_FENCED',
  'FINAL_COPY_VERIFIED',
  'PREVIOUS_STOPPED',
  'CANDIDATE_ISOLATED',
  'WRITE_EXPOSURE_POSSIBLE',
  'TRAFFIC_RELEASED',
];
const event = (phase, offset = 0) => ({
  phase,
  recordedAt: new Date(now + offset).toISOString(),
  evidenceSha256: hex(8),
});
const append = (prior, phase, offset = 0) =>
  proposeJournalAppend(prior.bytes, binding, prior.checkpointSha256, event(phase, offset), now);
const empty = { bytes: null, checkpointSha256: null };
function through(count) {
  return phases.slice(0, count).reduce((prev, phase) => append(prev, phase), empty);
}

test('ordered history crosses the sticky write boundary before traffic release', () => {
  const isolated = through(4);
  assert.equal(isolated.phase, 'CANDIDATE_ISOLATED');
  assert.equal(isolated.writeBoundary, 'NEVER_OPENED');
  assert.equal(isolated.finalCopyManifestSha256, hex(8));
  assert.equal(isolated.persisted, false);
  const exposed = append(isolated, 'WRITE_EXPOSURE_POSSIBLE');
  assert.equal(exposed.writeBoundary, 'POSSIBLE');
  assert.equal(exposed.rollbackDisposition, 'FORWARD_RECOVERY_OR_RECONCILIATION_REQUIRED');
  assert.equal(exposed.writerReleaseAuthorized, false);
  const released = append(exposed, 'TRAFFIC_RELEASED');
  assert.equal(released.writeBoundary, 'POSSIBLE');
  assert.equal(released.rollbackAuthorized, false);
  assert.throws(() => append(released, 'WRITERS_FENCED'));
  assert.equal(append(released, 'INTERRUPTED').writeBoundary, 'POSSIBLE');
});

test('interrupted journal is terminal and retains the last write boundary', () => {
  const before = append(through(3), 'INTERRUPTED');
  assert.equal(before.writeBoundary, 'NEVER_OPENED');
  assert.equal(before.rollbackDisposition, 'FENCE_AND_REVIEW');
  const after = append(through(5), 'INTERRUPTED');
  assert.equal(after.writeBoundary, 'POSSIBLE');
  assert.equal(after.rollbackDisposition, 'FORWARD_RECOVERY_OR_RECONCILIATION_REQUIRED');
  assert.throws(() => append(after, 'TRAFFIC_RELEASED'));
  assert.throws(() => append(before, 'CANDIDATE_ISOLATED'));
});

test('rejects skipped, reversed and unknown phases, future or decreasing timestamps', () => {
  assert.throws(() => append(empty, 'FINAL_COPY_VERIFIED'));
  assert.throws(() => append(through(4), 'TRAFFIC_RELEASED'));
  assert.throws(() => append(through(5), 'CANDIDATE_ISOLATED'));
  assert.throws(() => append(through(1), 'unknown'));
  assert.throws(() => append(empty, 'WRITERS_FENCED', 1));
  assert.throws(() => append(through(1), 'FINAL_COPY_VERIFIED', -1));
});

test('external checkpoint rejects a valid historical prefix and altered bytes', () => {
  const isolated = through(4);
  const exposed = append(isolated, 'WRITE_EXPOSURE_POSSIBLE');
  assert.throws(() =>
    validateTransitionJournal(isolated.bytes, binding, exposed.checkpointSha256, now),
  );
  assert.throws(() =>
    validateTransitionJournal(exposed.bytes, binding, isolated.checkpointSha256, now),
  );
  assert.throws(() => validateTransitionJournal(exposed.bytes, binding, null, now));
  assert.throws(() =>
    validateTransitionJournal(
      exposed.bytes,
      { ...binding, machineIdSha256: hex(99) },
      exposed.checkpointSha256,
      now,
    ),
  );
});

test('even rehashed malformed histories cannot reset exposure or break the chain', () => {
  const exposed = through(5);
  for (const mutate of [
    (j) => (j.entries[4].writeBoundary = 'NEVER_OPENED'),
    (j) => (j.entries[1].previousSha256 = hex(99)),
    (j) => (j.entries[2].sequence = 1),
    (j) => (j.entries[3].phase = 'INTERRUPTED'),
    (j) => (j.entries[4].evidenceSha256 = ''),
    (j) => (j.entries[4].unknown = true),
    (j) => (j.binding.finalVolumeIdentitySha256 = j.binding.previousVolumeIdentitySha256),
  ]) {
    const journal = JSON.parse(exposed.bytes.toString('utf8'));
    mutate(journal);
    const bytes = Buffer.from(JSON.stringify(journal));
    assert.throws(() => validateTransitionJournal(bytes, binding, hash(bytes), now));
  }
});
