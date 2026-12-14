import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'vitest';
import { artifactIdentity, canonicalRepository } from './repository-identity.mjs';
import { vpsReceiptDigest } from './staging-vps-lifecycle-policy.mjs';
import { validateDatabaseTransitionReceipt } from './staging-vps-database-receipt.mjs';
import {
  readDatabaseGuardianFiles,
  reviewDatabaseGuardianHandoff,
} from './staging-vps-database-guardian.mjs';

import { journalBinding, proposeJournalAppend } from './staging-vps-transition-journal.mjs';

const json = async (name) =>
  JSON.parse(
    await readFile(new URL('../infra/release/' + name + '.json', import.meta.url), 'utf8'),
  );
const policy = await json('postgres-recovery-transition');
const publication = await json('postgres-recovery-publication');
const now = Date.parse('2026-12-14T17:00:00.000Z');
const iso = (offset) => new Date(now + offset).toISOString();
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const names = ['postgres', 'redis', 'mailpit', 'api', 'landing', 'web', 'trainer', 'admin'];
const hex = (n) => n.toString(16).padStart(2, '0').repeat(32);

function fixture() {
  const identity = {
    machineIdSha256: hex(1),
    bootId: '00000000-0000-4000-8000-000000000001',
  };
  const request = {
    project: 'ovranto-staging-home',
    confirmation: 'PREPARE_SIGNED_HOME_STAGING',
    previous: {
      currentRepository: canonicalRepository,
      artifactRepository: canonicalRepository,
      sourceSha: 'a'.repeat(40),
      releaseRunId: '11',
      publishSha: 'c'.repeat(40),
      publishRun: '12',
    },
    target: {
      currentRepository: canonicalRepository,
      artifactRepository: canonicalRepository,
      sourceSha: 'b'.repeat(40),
      releaseRunId: '21',
      publishSha: 'd'.repeat(40),
      publishRun: '22',
    },
    rollbackRunId: '31',
    rollbackWorkflowSha: 'e'.repeat(40),
  };
  const accepted = {
    project: request.project,
    sourceSha: request.target.sourceSha,
    images: Object.fromEntries(
      ['runtime', 'migrate', 'landing', 'web', 'trainer', 'admin'].map((c, i) => [
        c,
        artifactIdentity(canonicalRepository).fullStackPrefix + c + '@sha256:' + hex(i + 10),
      ]),
    ),
    containers: Object.fromEntries(
      names.map((name, i) => [
        name,
        {
          id: hex(i + 20),
          imageId: name === 'postgres' ? policy.previousImageId : 'sha256:' + hex(i + 30),
          configHash: hex(i + 40),
        },
      ]),
    ),
    networkId: hex(50),
  };
  const vps = {
    profile: 'vps',
    binding: { ...identity, syntheticOnly: true },
    receipt: {
      schemaVersion: 3,
      acceptedAt: iso(-7200000),
      request,
      accepted,
      rollback: { runId: '31', runAttempt: 1, workflowSha: request.rollbackWorkflowSha },
      firewallSha256: hex(51),
      caddyUid: 999,
      scope: 'LOCAL_INSTALL_ONLY',
      ingressEnabled: false,
      bootAuthorized: false,
    },
    homeLifecycleAuthorized: false,
    ingressAuthorized: false,
  };
  const receipt = {
    schemaVersion: 1,
    profile: 'staging-postgres-isolated-transition',
    operationId: '00000000-0000-4000-8000-000000000002',
    mainSha: 'f'.repeat(40),
    legacyReceiptSha256: vpsReceiptDigest(vps),
    ...identity,
    applicationSourceSha: accepted.sourceSha,
    issuedAt: iso(-120000),
    expiresAt: iso(120000),
    phase: 'CANDIDATE_ISOLATED',
    writeBoundary: 'NEVER_OPENED',
    previous: {
      containerId: accepted.containers.postgres.id,
      imageId: accepted.containers.postgres.imageId,
      configHash: accepted.containers.postgres.configHash,
      volumeIdentitySha256: hex(52),
    },
    candidate: {
      containerId: hex(53),
      imageRef: policy.candidateRef,
      imageId: publication.registryDigest,
      runtimeDigest: publication.runtimeDigest,
      runtimeConfigDigest: publication.runtimeConfigDigest,
      configHash: hex(54),
      volumeIdentitySha256: hex(55),
      systemIdentifierSha256: hex(56),
    },
    rehearsalVolumeIdentitySha256: hex(57),
    evidence: {
      publicationReceiptSha256: policy.publicationReceiptSha256,
      privateCopyAcceptanceSha256: hex(58),
      independentRecoverySha256: hex(59),
      finalCopyManifestSha256: hex(60),
      barrierSha256: hex(61),
      journalSha256: hex(62),
      freshSecurityReviewSha256: hex(63),
    },
  };
  const context = {
    vps,
    identity,
    reviewedMainSha: receipt.mainSha,
    reviewedEvidence: structuredClone(receipt.evidence),
    securityScanAt: iso(-3600000),
    securityReviewExpiresAt: iso(86400000),
    observed: {
      operationId: receipt.operationId,
      observedAt: iso(-1000),
      previous: structuredClone(receipt.previous),
      candidate: structuredClone(receipt.candidate),
      rehearsalVolumeIdentitySha256: receipt.rehearsalVolumeIdentitySha256,
      previousSystemIdentifierSha256: receipt.candidate.systemIdentifierSha256,
      previousStopped: true,
      candidateIsolatedHealthy: true,
      writerFenceVerified: true,
      ingressClosed: true,
      barrierPresent: true,
      writeBoundary: 'NEVER_OPENED',
    },
  };
  return { receipt, context };
}

function verify(f, rebind = true) {
  const bytes = Buffer.from(JSON.stringify(f.receipt));
  if (rebind) f.context.verifiedReceiptSha256 = hash(bytes);
  return validateDatabaseTransitionReceipt(policy, publication, bytes, f.context, now);
}

test('binds exact receipt bytes to the accepted release and isolated candidate without granting GO', () => {
  const f = fixture();
  const result = verify(f);
  assert.equal(result.receiptSha256, f.context.verifiedReceiptSha256);
  assert.equal(result.receiptConsistent, true);
  assert.equal(result.status, 'HOLD');
  for (const key of Object.keys(result).filter((key) => key.endsWith('Authorized'))) {
    assert.equal(result[key], false);
  }
  assert.equal(result.signatureVerificationPerformed, false);
  assert.equal(result.liveInspectionPerformed, false);
  f.receipt.candidate.configHash = hex(90);
  assert.throws(() => verify(f, false));
});

test('rejects receipt and runtime identity drift, duplicate volumes and candidate reuse', () => {
  for (const mutate of [
    (f) => (f.receipt.applicationSourceSha = 'a'.repeat(40)),
    (f) => (f.receipt.legacyReceiptSha256 = hex(90)),
    (f) => (f.receipt.bootId = '00000000-0000-4000-8000-000000000099'),
    (f) => (f.receipt.mainSha = 'a'.repeat(40)),
    (f) => (f.receipt.candidate.imageRef = 'latest'),
    (f) => (f.receipt.candidate.imageId = f.receipt.previous.imageId),
    (f) => (f.receipt.candidate.runtimeConfigDigest = 'sha256:' + hex(90)),
    (f) => (f.receipt.candidate.containerId = f.receipt.previous.containerId),
    (f) => (f.receipt.candidate.volumeIdentitySha256 = f.receipt.rehearsalVolumeIdentitySha256),
    (f) => (f.receipt.previous.volumeIdentitySha256 = f.receipt.rehearsalVolumeIdentitySha256),
    (f) => (f.context.observed.candidate.configHash = hex(90)),
    (f) => (f.context.observed.previousSystemIdentifierSha256 = hex(90)),
    (f) => (f.context.observed.candidate.volumeIdentitySha256 = hex(90)),
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => verify(f));
  }
});

test('rejects absent or changed evidence and unsafe transition states', () => {
  for (const mutate of [
    (f) => delete f.receipt.evidence.independentRecoverySha256,
    (f) => (f.receipt.evidence.journalSha256 = hex(90)),
    (f) => (f.receipt.phase = 'TRAFFIC_RELEASED'),
    (f) => (f.receipt.writeBoundary = 'POSSIBLE'),
    (f) => (f.context.observed.writeBoundary = 'POSSIBLE'),
    (f) => (f.context.observed.previousStopped = false),
    (f) => (f.context.observed.candidateIsolatedHealthy = false),
    (f) => (f.context.observed.writerFenceVerified = false),
    (f) => (f.context.observed.ingressClosed = false),
    (f) => (f.context.observed.barrierPresent = false),
    (f) => (f.receipt.activationAuthorized = true),
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => verify(f));
  }
});

test('rejects expired or stale observations and security reviews', () => {
  for (const mutate of [
    (f) => (f.receipt.expiresAt = iso(0)),
    (f) => (f.receipt.expiresAt = iso(3600000)),
    (f) => (f.receipt.issuedAt = iso(1000)),
    (f) => (f.context.observed.observedAt = iso(-61000)),
    (f) => (f.context.observed.observedAt = iso(1000)),
    (f) => (f.context.securityScanAt = iso(-86400001)),
    (f) => (f.context.securityReviewExpiresAt = iso(0)),
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => verify(f));
  }
});

function guardianFixture() {
  const f = fixture();
  const { vps, identity } = f.context;
  const reports = Object.fromEntries(
    ['postgres', 'redis', 'media', 'privateInputs'].map((name) => [
      name,
      Buffer.from('synthetic ' + name),
    ]),
  );
  const review = {
    schemaVersion: 1,
    project: vps.receipt.request.project,
    release: structuredClone(vps.receipt.request),
    reviewedAt: iso(-240000),
    drillStartedAt: iso(-3600000),
    drillCompletedAt: iso(-300000),
    recoveryPointAt: iso(-4000000),
    review: 'OWNER_REVIEWED_INDEPENDENT_RESTORE',
    artifacts: Object.fromEntries(
      ['postgres', 'redis', 'media'].map((name) => [
        name,
        {
          sha256: hash(reports[name]),
          storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
          result: 'ISOLATED_RESTORE_REVIEWED_PASS',
        },
      ]),
    ),
  };
  const evidence = {
    schemaVersion: 1,
    profile: 'vps',
    receiptSha256: vpsReceiptDigest(vps),
    reviewSha256: hash(JSON.stringify(review)),
    sourceMachineIdSha256: identity.machineIdSha256,
    restoreMachineIdSha256: hex(70),
    repositoryIdSha256: hex(71),
    storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
    recoveryPointAt: review.recoveryPointAt,
    snapshots: Object.fromEntries(
      Object.entries({
        postgres: 'DATABASE_AND_MIGRATIONS_VERIFIED',
        redis: 'AOF_TTL_AND_SECURITY_STATE_VERIFIED',
        media: 'REFERENCES_HASHES_AND_TOMBSTONES_VERIFIED',
      }).map(([name, result], i) => [
        name,
        {
          snapshotIdSha256: hex(i + 72),
          pointAt: review.recoveryPointAt,
          verifiedAt: review.drillCompletedAt,
          result,
        },
      ]),
    ),
    consistency: 'QUIESCED_WRITERS_REVIEWED',
    privateInputs: {
      reportSha256: hash(reports.privateInputs),
      result: 'SEPARATE_KEY_AND_PRIVATE_INPUT_RECOVERY_REVIEWED',
      storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
    },
    review: review.review,
  };
  const recovery = { evidence, review, reports };
  const files = {
    barrier: Buffer.from('synthetic barrier'),
  };
  Object.assign(f.receipt.evidence, {
    barrierSha256: hash(files.barrier),
    independentRecoverySha256: hash(JSON.stringify(evidence)),
  });
  const binding = journalBinding(f.receipt);
  let next = { bytes: null, checkpointSha256: null };
  for (const phase of [
    'WRITERS_FENCED',
    'FINAL_COPY_VERIFIED',
    'PREVIOUS_STOPPED',
    'CANDIDATE_ISOLATED',
  ]) {
    next = proposeJournalAppend(
      next.bytes,
      binding,
      next.checkpointSha256,
      {
        phase,
        recordedAt: iso(-180000),
        evidenceSha256:
          phase === 'FINAL_COPY_VERIFIED' ? f.receipt.evidence.finalCopyManifestSha256 : hex(80),
      },
      now,
    );
  }
  files.journal = next.bytes;
  f.receipt.evidence.journalSha256 = next.checkpointSha256;
  f.context.journalCheckpointSha256 = next.checkpointSha256;
  f.context.reviewedEvidence = structuredClone(f.receipt.evidence);
  files.receipt = Buffer.from(JSON.stringify(f.receipt));
  const calls = [];
  let locked = false;
  const adapters = {
    withLock: async (fn) => {
      assert.equal(locked, false);
      locked = true;
      calls.push('lock');
      try {
        return await fn();
      } finally {
        locked = false;
        calls.push('unlock');
      }
    },
    guard: () => {
      assert.equal(locked, true);
      calls.push('guard');
    },
    readFiles: () => {
      assert.equal(locked, true);
      calls.push('files');
      return files;
    },
    verifyReceiptSignature: (bytes) => {
      assert.equal(locked, true);
      calls.push('signature');
      return hash(bytes);
    },
    collectContext: () => {
      assert.equal(locked, true);
      calls.push('context');
      return f.context;
    },
    readRecovery: (vps, identity) => {
      assert.equal(locked, true);
      assert.deepEqual(vps, f.context.vps);
      assert.deepEqual(identity, f.context.identity);
      calls.push('recovery');
      return recovery;
    },
    clock: () => now,
  };
  return { ...f, files, recovery, calls, adapters };
}

test('Guardian handoff validates all recovery reports and repeats observations under the lock', async () => {
  const f = guardianFixture();
  const result = await reviewDatabaseGuardianHandoff(policy, publication, f.adapters);
  assert.equal(result.guardianReviewConsistent, true);
  assert.equal(result.existingRecoveryGateChecked, true);
  assert.equal(result.status, 'HOLD');
  assert.equal(result.automaticBootAuthorized, false);
  assert.equal(result.candidateResumeAuthorized, false);
  assert.equal(result.writerReleaseAuthorized, false);
  assert.equal(result.ingressAuthorized, false);
  assert.deepEqual(f.calls, [
    'lock',
    'guard',
    'files',
    'signature',
    'guard',
    'context',
    'recovery',
    'guard',
    'files',
    'context',
    'recovery',
    'guard',
    'files',
    'unlock',
  ]);
});

test('Guardian refuses changed private files, runtime, recovery evidence or missing adapters', async () => {
  for (const mutate of [
    (f) => {
      delete f.adapters.verifyReceiptSignature;
    },
    (f) => {
      f.adapters.verifyReceiptSignature = () => hex(99);
    },
    (f) => {
      f.files.barrier = Buffer.from('changed barrier');
    },
    (f) => {
      f.files.journal = Buffer.from('changed journal');
    },
    (f) => {
      f.context.journalCheckpointSha256 = hex(99);
    },
    (f) => {
      f.recovery.reports.redis = Buffer.from('changed report');
    },
    (f) => {
      f.recovery.evidence.restoreMachineIdSha256 = f.context.identity.machineIdSha256;
    },
    (f) => {
      const original = f.adapters.readFiles;
      let reads = 0;
      f.adapters.readFiles = () => {
        const result = original();
        if (++reads === 3) result.journal = Buffer.from('changed at final check');
        return result;
      };
    },
    (f) => {
      const original = f.adapters.collectContext;
      let reads = 0;
      f.adapters.collectContext = () => {
        const result = original();
        if (++reads === 2) result.observed.writerFenceVerified = false;
        return result;
      };
    },
    (f) => {
      const original = f.adapters.readRecovery;
      let reads = 0;
      f.adapters.readRecovery = (...args) => {
        const result = original(...args);
        if (++reads === 2) result.reports.privateInputs = Buffer.from('changed input report');
        return result;
      };
    },
  ]) {
    const f = guardianFixture();
    mutate(f);
    await assert.rejects(
      reviewDatabaseGuardianHandoff(policy, publication, f.adapters),
      /^Error: Database Guardian handoff rejected; HOLD$/,
    );
  }
});

test('private handoff reader checks fixed paths, bounded reads and fails closed', () => {
  const checked = [];
  const data = readDatabaseGuardianFiles({
    guard: () => checked.push('guard'),
    verifyPath: (path, kind) => checked.push(kind + ':' + path),
    list: () => [],
    read: (path, limit) => {
      assert.equal(limit, 32768);
      return Buffer.from(path);
    },
  });
  assert.deepEqual(Object.keys(data).sort(), ['barrier', 'journal', 'receipt']);
  assert.equal(
    data.barrier.toString(),
    '/etc/ovranto/staging-home/vps-postgres-transition-barrier.json',
  );
  assert.equal(checked.filter((entry) => entry === 'guard').length, 5);
  assert.throws(() =>
    readDatabaseGuardianFiles({
      guard: () => {},
      verifyPath: () => {},
      list: () => [],
      read: () => Buffer.alloc(32769),
    }),
  );
});

test('Guardian rejects orphaned pending journal publication before reading receipt', () => {
  assert.throws(() =>
    readDatabaseGuardianFiles({
      guard: () => {},
      verifyPath: () => {},
      list: () => ['.vps-postgres-transition-journal.json.pending-crash'],
      read: () => {
        assert.fail('must not read files');
      },
    }),
  );
});
