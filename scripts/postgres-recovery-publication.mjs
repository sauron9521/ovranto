import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashFile } from './postgres-recovery-admission.mjs';
import { validateIndexIdentity } from './postgres-recovery-oci-index.mjs';

const hex = /^[a-f0-9]{64}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const id = /^[1-9][0-9]*$/;

export function validatePublication(record, admission, index, receipt, security) {
  validateIndexIdentity(admission, index);
  assert.equal(record.schemaVersion, 1);
  assert.equal(record.repository, admission.repository);
  assert.equal(record.packageName, admission.packageName);
  assert.equal(record.registryDigest, index.indexDigest);
  assert.equal(record.runtimeDigest, index.runtimeDigest);
  assert.equal(record.runtimeConfigDigest, index.runtimeConfigDigest);
  assert.equal(record.attestationDigest, index.attestationDigest);
  assert.match(record.registryDigest, digest);
  assert.match(record.publisherSha, /^[a-f0-9]{40}$/);
  for (const key of ['publisherRunId', 'publisherRunAttempt', 'artifactId']) {
    assert.match(record[key], id);
  }
  for (const key of ['artifactZipSha256', 'receiptSha256']) assert.match(record[key], hex);
  assert.equal(record.retention, 'HOLD_ALL');
  for (const key of [
    'inventoryComplete',
    'deletionAuthorized',
    'deploymentAuthorized',
    'privateCopyAuthorized',
  ]) {
    assert.equal(record[key], false);
  }

  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.profile, 'inactive-postgres-recovery-publication');
  assert.equal(receipt.repository, record.repository);
  assert.deepEqual(receipt.candidate, admission);
  for (const key of ['publisherSha', 'publisherRunId', 'publisherRunAttempt']) {
    assert.equal(receipt[key], record[key]);
  }
  assert.equal(receipt.registryRef, record.packageName + '@' + record.registryDigest);
  assert.equal(receipt.imageId, admission.imageId);
  assert.equal(
    receipt.tag,
    record.packageName +
      ':sha-' +
      admission.sourceSha +
      '-run-' +
      admission.runId +
      '-attempt-' +
      admission.runAttempt,
  );
  assert.deepEqual(receipt.registryIndex, {
    digest: record.registryDigest,
    runtimeDigest: record.runtimeDigest,
    runtimeConfigDigest: record.runtimeConfigDigest,
    attestationDigest: record.attestationDigest,
  });
  assert.equal(receipt.publicationMode, 'RECONCILE_EXISTING_RECOVERY');
  assert.equal(receipt.reconciledFailedRunId, index.failedRunId);
  assert.equal(receipt.retention, 'HOLD_ALL');
  assert.equal(receipt.deploymentAuthorized, false);
  for (const key of [
    'indexEvidenceSha256',
    'freshSbomSha256',
    'freshScanSha256',
    'securityReviewSha256',
    'securityDispositionSha256',
    'candidateManifestSha256',
  ]) {
    assert.match(receipt[key], hex);
  }
  assert.equal(security.publicationAllowed, true);
  assert.equal(security.scan.severities.critical, 0);
  assert.equal(security.scan.severities.unknown, 0);
  assert.equal(security.vex.reviewValid, true);
  assert.equal(security.vex.unresolvedHigh, 0);
  assert.equal(security.vex.notAffectedHigh, 1);
  assert.equal(security.scan.severities.high, 1);
}

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

// Content verification only; the caller must verify the ZIP metadata and
// cryptographic attestations before treating this as publication evidence.
export async function verifyPublicationFiles(record, archive, directory, contractDirectory) {
  assert.equal(await hashFile(archive), record.artifactZipSha256);
  const admission = await json(join(contractDirectory, 'postgres-recovery-admission.json'));
  const indexPath = join(contractDirectory, 'postgres-recovery-oci-index.json');
  const index = await json(indexPath);
  const receiptPath = join(directory, 'receipt.json');
  assert.equal(await hashFile(receiptPath), record.receiptSha256);
  const receipt = await json(receiptPath);
  const security = await json(join(directory, 'security.json'));
  validatePublication(record, admission, index, receipt, security);
  for (const [key, path] of [
    ['freshSbomSha256', join(directory, 'fresh.spdx.json')],
    ['freshScanSha256', join(directory, 'fresh.grype.json')],
    ['securityDispositionSha256', join(directory, 'security.json')],
    ['indexEvidenceSha256', indexPath],
    ['securityReviewSha256', join(contractDirectory, 'postgres-recovery-security-review.json')],
  ]) {
    assert.equal(await hashFile(path), receipt[key], key + ' mismatch');
  }
  return {
    registryRef: receipt.registryRef,
    receiptSha256: record.receiptSha256,
    retention: 'HOLD_ALL',
    inventoryComplete: false,
    deploymentAuthorized: false,
    privateCopyAuthorized: false,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [archive, directory] = process.argv.slice(2);
  assert.equal(process.argv.length, 4);
  const contracts = 'infra/release';
  const record = await json(join(contracts, 'postgres-recovery-publication.json'));
  console.log(JSON.stringify(await verifyPublicationFiles(record, archive, directory, contracts)));
}
