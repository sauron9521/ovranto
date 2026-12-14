// VPS10c: isolated candidate Guardian review, never an online boot gate.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { readPrivateRecoveryFile } from './staging-home-recovery-gate.mjs';
import { databaseTransitionBarrier } from './staging-vps-database-barrier.mjs';
import { validateDatabaseTransitionReceipt } from './staging-vps-database-receipt.mjs';
import { validateVpsRecoveryEvidence } from './staging-vps-recovery-policy.mjs';
import { journalBinding, validateTransitionJournal } from './staging-vps-transition-journal.mjs';
import { assertNoPendingJournalPublication } from './staging-vps-transition-journal-store.mjs';

const root = '/etc/ovranto/staging-home';
const files = Object.freeze({
  receipt: root + '/vps-postgres-transition-receipt.json',
  barrier: databaseTransitionBarrier,
  journal: root + '/vps-postgres-transition-journal.json',
});
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());

// A future trusted caller supplies the existing operation-lock guard and
// root-owned ancestor verifier. No CLI, caller-selected paths or writes.
export function readDatabaseGuardianFiles({
  guard,
  verifyPath,
  read = readPrivateRecoveryFile,
  list = readdirSync,
}) {
  guard();
  verifyPath(root, 'directory');
  assertNoPendingJournalPublication(list(root));
  const snapshot = Object.fromEntries(
    Object.entries(files).map(([key, path]) => {
      guard();
      verifyPath(path, 'file');
      const bytes = read(path, 32768);
      assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 32768);
      return [key, Buffer.from(bytes)];
    }),
  );
  guard();
  verifyPath(root, 'directory');
  assertNoPendingJournalPublication(list(root));
  return snapshot;
}

function snapshot(value) {
  exact(value, Object.keys(files));
  return Object.fromEntries(
    Object.entries(value).map(([key, bytes]) => {
      assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 32768);
      return [key, Buffer.from(bytes)];
    }),
  );
}

function checkReview(policy, publication, bytes, context, recovery, verifiedSha, now) {
  exact(recovery, ['evidence', 'review', 'reports']);
  const result = validateVpsRecoveryEvidence(
    recovery.evidence,
    context.vps,
    context.identity,
    recovery.review,
    recovery.reports,
    now,
  );
  // The existing recovery evidence includes the review and all four report
  // hashes. Bind its exact serialization, not a separate asserted GO.
  assert.equal(
    context.reviewedEvidence.independentRecoverySha256,
    hash(JSON.stringify(recovery.evidence)),
  );
  assert.equal(context.reviewedEvidence.barrierSha256, hash(bytes.barrier));
  assert.equal(context.reviewedEvidence.journalSha256, hash(bytes.journal));
  const receipt = validateDatabaseTransitionReceipt(
    policy,
    publication,
    bytes.receipt,
    { ...context, verifiedReceiptSha256: verifiedSha },
    now,
  );
  const record = JSON.parse(bytes.receipt.toString('utf8'));
  const journal = validateTransitionJournal(
    bytes.journal,
    journalBinding(record),
    context.journalCheckpointSha256,
    now,
  );
  assert.equal(journal.phase, 'CANDIDATE_ISOLATED');
  assert.equal(journal.writeBoundary, 'NEVER_OPENED');
  assert.equal(journal.finalCopyManifestSha256, record.evidence.finalCopyManifestSha256);
  assert.ok(Date.parse(journal.recordedAt) <= Date.parse(record.issuedAt));
  assert.equal(result.operatorReviewed, true);
  return receipt;
}

const stableContext = (context) => {
  const clone = structuredClone(context);
  delete clone.observed.observedAt;
  return clone;
};

// All adapters are mandatory; no privileged defaults or activation callback.
// An independently verified signature and genuinely observed runtime are
// future integration requirements, not established by this composition.
export async function reviewDatabaseGuardianHandoff(policy, publication, adapters) {
  try {
    for (const name of [
      'withLock',
      'guard',
      'readFiles',
      'verifyReceiptSignature',
      'collectContext',
      'readRecovery',
      'clock',
    ])
      assert.equal(typeof adapters?.[name], 'function');
    return await adapters.withLock(async () => {
      await adapters.guard();
      const first = snapshot(await adapters.readFiles());
      const verifiedSha = await adapters.verifyReceiptSignature(Buffer.from(first.receipt));
      assert.equal(verifiedSha, hash(first.receipt));
      await adapters.guard();
      const context = structuredClone(await adapters.collectContext());
      const recovery = await adapters.readRecovery(context.vps, context.identity);
      const recoveryDigest = hash(JSON.stringify(recovery.evidence));
      const initial = checkReview(
        policy,
        publication,
        first,
        context,
        recovery,
        verifiedSha,
        adapters.clock(),
      );
      await adapters.guard();
      const second = snapshot(await adapters.readFiles());
      assert.deepEqual(second, first);
      const current = structuredClone(await adapters.collectContext());
      assert.deepEqual(stableContext(current), stableContext(context));
      assert.ok(Date.parse(current.observed.observedAt) >= Date.parse(context.observed.observedAt));
      const refreshed = await adapters.readRecovery(current.vps, current.identity);
      assert.equal(hash(JSON.stringify(refreshed.evidence)), recoveryDigest);
      assert.deepEqual(
        checkReview(policy, publication, second, current, refreshed, verifiedSha, adapters.clock()),
        initial,
      );
      await adapters.guard();
      assert.deepEqual(snapshot(await adapters.readFiles()), first);
      return {
        ...initial,
        guardianReviewConsistent: true,
        existingRecoveryGateChecked: true,
        automaticBootAuthorized: false,
      };
    });
  } catch {
    throw new Error('Database Guardian handoff rejected; HOLD');
  }
}
