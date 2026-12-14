import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  evidenceKeys,
  reviewArchiveHealth,
  reviewBackupAdmission,
  validateBackupPolicy,
} from './postgres-recovery-b2.mjs';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../infra/release/' + name + '.json', import.meta.url), 'utf8'));
const policy = read('postgres-recovery-b2');
const transition = read('postgres-recovery-transition');
const now = Date.parse('2026-12-14T12:00:00.000Z');

function denied(result) {
  for (const key of [
    'activationAuthorized',
    'archiveChangeAuthorized',
    'retentionDeletionAuthorized',
    'productionAuthorized',
    'betaAuthorized',
  ]) {
    assert.equal(result[key], false);
  }
}

test('requires the inactive encrypted repository policy and disables expiration', () => {
  validateBackupPolicy(policy, transition);
  for (const patch of [
    { automaticExpire: true },
    { cipher: 'none' },
    { archiveMode: 'ASYNCHRONOUS' },
    { transport: 'TLS_DISABLED' },
    { repositoryPath: '/ovranto/production/postgres' },
    { activationAuthorized: true },
    { retentionDeletionAuthorized: true },
  ]) {
    assert.throws(() => validateBackupPolicy({ ...policy, ...patch }, transition));
  }
});

test('complete reference hashes do not authorize backup activation', () => {
  const input = {
    environment: 'staging',
    candidateRef: policy.candidateRef,
    evidence: Object.fromEntries(evidenceKeys.map((key) => [key, 'a'.repeat(64)])),
  };
  const result = reviewBackupAdmission(policy, transition, input);
  assert.equal(result.status, 'HOLD');
  assert.equal(result.evidenceReferencesComplete, true);
  assert.equal(result.externalVerificationPerformed, false);
  denied(result);
  for (const key of evidenceKeys) {
    const evidence = { ...input.evidence };
    delete evidence[key];
    const missing = reviewBackupAdmission(policy, transition, { ...input, evidence });
    assert.ok(missing.blockers.includes('MISSING_EVIDENCE:' + key));
    assert.equal(missing.evidenceReferencesComplete, false);
    denied(missing);
  }
  assert.ok(
    reviewBackupAdmission(policy, transition, {
      ...input,
      environment: 'production',
    }).blockers.includes('STAGING_ONLY'),
  );
});

function healthy() {
  return {
    candidateRef: policy.candidateRef,
    observedAt: '2026-12-14T11:59:00.000Z',
    lastVerifiedBackupAt: '2026-12-14T02:05:00.000Z',
    lastVerifiedArchiveProbeAt: '2026-12-14T11:55:00.000Z',
    repositoryCheckPassed: true,
    walReadyCount: 0,
    oldestWalReadyAgeSeconds: 0,
    archiveFailuresSincePreviousObservation: 0,
    freeBytes: 20 * 1024 ** 3,
  };
}

test('healthy observation does not prove RPO, RTO or authorize operation', () => {
  const result = reviewArchiveHealth(policy, transition, healthy(), now);
  assert.equal(result.status, 'OBSERVATION_HEALTHY');
  assert.deepEqual(result.reasons, []);
  assert.equal(result.rpoProven, false);
  assert.equal(result.rtoProven, false);
  denied(result);
});

test('fails closed for stale or inconsistent archive observations and disk pressure', () => {
  const cases = [
    [{ observedAt: '2026-12-14T11:00:00.000Z' }, 'OBSERVATION_STALE_OR_INVALID'],
    [{ observedAt: '2026-12-14T12:01:00.000Z' }, 'OBSERVATION_STALE_OR_INVALID'],
    [{ lastVerifiedBackupAt: '2026-12-12T00:00:00.000Z' }, 'BACKUP_STALE_OR_UNKNOWN'],
    [{ lastVerifiedArchiveProbeAt: '2026-12-14T10:00:00.000Z' }, 'WAL_PROBE_STALE_OR_UNKNOWN'],
    [{ lastVerifiedArchiveProbeAt: '2026-12-14T12:00:00.000Z' }, 'WAL_PROBE_STALE_OR_UNKNOWN'],
    [{ repositoryCheckPassed: false }, 'REPOSITORY_CHECK_FAILED_OR_UNKNOWN'],
    [{ walReadyCount: -1 }, 'WAL_QUEUE_UNKNOWN'],
    [{ oldestWalReadyAgeSeconds: 1 }, 'WAL_QUEUE_STALE_OR_INCONSISTENT'],
    [{ walReadyCount: 2, oldestWalReadyAgeSeconds: 601 }, 'WAL_QUEUE_STALE_OR_INCONSISTENT'],
    [{ archiveFailuresSincePreviousObservation: 1 }, 'ARCHIVE_FAILURE_OR_UNKNOWN'],
    [{ archiveFailuresSincePreviousObservation: undefined }, 'ARCHIVE_FAILURE_OR_UNKNOWN'],
    [{ freeBytes: 1024 }, 'DISK_PRESSURE_OR_UNKNOWN'],
    [{ candidateRef: 'latest' }, 'CANDIDATE_CHANGED'],
  ];
  for (const [patch, reason] of cases) {
    const result = reviewArchiveHealth(policy, transition, { ...healthy(), ...patch }, now);
    assert.equal(result.status, 'HOLD');
    assert.ok(result.reasons.includes(reason), reason);
    denied(result);
  }
  assert.equal(reviewArchiveHealth(policy, transition, {}, now).status, 'HOLD');
});
