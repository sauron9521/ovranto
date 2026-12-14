import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { validatePublication } from './postgres-recovery-publication.mjs';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../infra/release/' + name + '.json', import.meta.url), 'utf8'));
const record = read('postgres-recovery-publication');
const admission = read('postgres-recovery-admission');
const index = read('postgres-recovery-oci-index');

function fixture() {
  return {
    schemaVersion: 1,
    profile: 'inactive-postgres-recovery-publication',
    repository: record.repository,
    candidate: structuredClone(admission),
    publisherSha: record.publisherSha,
    publisherRunId: record.publisherRunId,
    publisherRunAttempt: record.publisherRunAttempt,
    registryRef: record.packageName + '@' + record.registryDigest,
    tag:
      record.packageName +
      ':sha-' +
      admission.sourceSha +
      '-run-' +
      admission.runId +
      '-attempt-' +
      admission.runAttempt,
    imageId: admission.imageId,
    registryIndex: {
      digest: record.registryDigest,
      runtimeDigest: record.runtimeDigest,
      runtimeConfigDigest: record.runtimeConfigDigest,
      attestationDigest: record.attestationDigest,
    },
    publicationMode: 'RECONCILE_EXISTING_RECOVERY',
    reconciledFailedRunId: index.failedRunId,
    indexEvidenceSha256: 'a'.repeat(64),
    freshSbomSha256: 'b'.repeat(64),
    freshScanSha256: 'c'.repeat(64),
    securityReviewSha256: 'd'.repeat(64),
    securityDispositionSha256: 'e'.repeat(64),
    candidateManifestSha256: 'f'.repeat(64),
    retention: 'HOLD_ALL',
    deploymentAuthorized: false,
  };
}

const security = {
  publicationAllowed: true,
  scan: { severities: { critical: 0, high: 1, unknown: 0 } },
  vex: { reviewValid: true, unresolvedHigh: 0, notAffectedHigh: 1 },
};
const validate = (receipt, publication = record, disposition = security) =>
  validatePublication(publication, admission, index, receipt, disposition);

test('binds the published root, original candidate and exact successful signer run', () => {
  validate(fixture());
  for (const patch of [
    { registryRef: record.packageName + ':latest' },
    { registryIndex: { ...fixture().registryIndex, runtimeDigest: record.registryDigest } },
    { candidate: { ...admission, sourceSha: 'a'.repeat(40) } },
    { publisherRunId: index.failedRunId },
    { publisherSha: index.failedPublisherSha },
    { publicationMode: 'PUBLISH_INACTIVE_RECOVERY' },
    { retention: 'DELETE' },
    { deploymentAuthorized: true },
  ]) {
    assert.throws(() => validate({ ...fixture(), ...patch }));
  }
});

test('publication never authorizes inventory completion, deletion or private copy', () => {
  for (const key of [
    'inventoryComplete',
    'deletionAuthorized',
    'deploymentAuthorized',
    'privateCopyAuthorized',
  ]) {
    assert.throws(() => validate(fixture(), { ...record, [key]: true }));
  }
  assert.throws(() => validate(fixture(), { ...record, registryDigest: record.runtimeConfigDigest }));
  assert.throws(() => validate(fixture(), record, { ...security, publicationAllowed: false }));
  assert.throws(() =>
    validate(fixture(), record, {
      ...security,
      vex: { ...security.vex, unresolvedHigh: 1 },
    }),
  );
});
