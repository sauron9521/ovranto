import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  validateRecord,
  validateMetadata,
  validateEvidence,
} from './authz-candidate-admission.mjs';

const record = JSON.parse(
  readFileSync(new URL('../infra/release/authz-candidate-admission.json', import.meta.url), 'utf8'),
);
const bytes = (object) => Buffer.from(JSON.stringify(object));
const hash = (value) => createHash('sha256').update(value).digest('hex');
const repository = { id: 1455816474, full_name: record.repository };
const makeRun = () => ({
  id: Number(record.runId),
  run_attempt: record.runAttempt,
  path: '.github/workflows/publish-authz-candidate.yml',
  head_sha: record.sourceSha,
  head_branch: 'main',
  event: 'workflow_dispatch',
  status: 'completed',
  conclusion: 'success',
  repository,
  head_repository: repository,
});
const makeArtifact = () => ({
  id: Number(record.artifactId),
  name: 'authz-candidate-digest-' + record.runId + '-' + record.runAttempt,
  digest: record.artifactDigest,
  expired: false,
  workflow_run: {
    id: Number(record.runId),
    head_sha: record.sourceSha,
    head_branch: 'main',
    repository_id: repository.id,
    head_repository_id: repository.id,
  },
});
function fixture() {
  const files = {
    'base-receipt.json': bytes({
      source: {
        repository: record.repository,
        commit: record.sourceSha,
        runId: record.releaseRunId,
      },
      publication: { commit: record.publisherSha, runId: record.publishRunId },
      images: { runtime: { ref: record.runtimeRef }, migrate: { ref: record.migrateRef } },
    }),
    'candidate.spdx.json': bytes({
      spdxVersion: 'SPDX-2.3',
      SPDXID: 'SPDXRef-DOCUMENT',
      dataLicense: 'CC0-1.0',
      name: 'fixture',
      documentNamespace: 'https://example.test/fixture',
      packages: [{ SPDXID: 'SPDXRef-Node', name: 'node' }],
    }),
    'candidate.grype.json': bytes({ matches: [], descriptor: { name: 'grype' } }),
    'smoke.log': Buffer.from(
      '/health/live 200\n/health/ready 200\n/v1/users/me 401\nAUTHZ_CANDIDATE_CONTAINER_SMOKE_PASS\n',
    ),
  };
  const receipt = {
    schemaVersion: 1,
    profile: 'isolated-authz-candidate',
    repository: record.repository,
    sourceSha: record.sourceSha,
    publication: {
      workflow: '.github/workflows/publish-authz-candidate.yml',
      runId: record.runId,
      runAttempt: record.runAttempt,
    },
    base: {
      runtime: record.runtimeRef,
      migrate: record.migrateRef,
      releaseRunId: record.releaseRunId,
      publisherSha: record.publisherSha,
      publishRunId: record.publishRunId,
    },
    candidate: { ref: record.candidateRef, imageId: record.candidateImageId },
    evidence: {},
    deploymentAuthorized: false,
    cutoverAuthorized: false,
  };
  function seal() {
    receipt.evidence = Object.fromEntries(
      Object.entries(files)
        .filter(([name]) => name !== 'receipt.json')
        .map(([name, value]) => [name, hash(value)]),
    );
    files['receipt.json'] = bytes(receipt);
    return { ...record, receiptSha256: hash(files['receipt.json']) };
  }
  return { files, receipt, seal };
}

test('reviewed record cannot grant deployment or accept mutable or substituted refs', () => {
  validateRecord(record);
  for (const update of [
    { deploymentAuthorized: true },
    { cutoverAuthorized: true },
    { sourceSha: 'main' },
    { candidateRef: record.candidateRef.split('@')[0] + ':latest' },
    { migrateRef: record.runtimeRef },
    { artifactDigest: 'bad' },
    { publishRunId: record.runId },
    { runAttempt: 0 },
    { repository: 'foreign/repo' },
  ])
    assert.throws(() => validateRecord({ ...record, ...update }));
});

test('exact successful canonical run and artifact metadata required', () => {
  validateMetadata(record, makeRun(), makeArtifact());
  for (const update of [
    { run_attempt: 2 },
    { conclusion: 'failure' },
    { head_sha: 'a'.repeat(40) },
    { head_branch: 'feature' },
    { event: 'push' },
    { head_repository: { ...repository, id: 1 } },
  ])
    assert.throws(() => validateMetadata(record, { ...makeRun(), ...update }, makeArtifact()));
  for (const update of [
    { expired: true },
    { id: 1 },
    { digest: 'sha256:' + 'a'.repeat(64) },
    { name: 'authz-candidate-diagnostics-' + record.runId + '-1' },
    { workflow_run: { ...makeArtifact().workflow_run, repository_id: 1 } },
  ])
    assert.throws(() => validateMetadata(record, makeRun(), { ...makeArtifact(), ...update }));
});

test('receipt and all four evidence files are hash-bound', () => {
  const { files, seal } = fixture();
  const r = seal();
  assert.equal(validateEvidence(r, files).scan.findings, 0);
  for (const name of Object.keys(files)) {
    assert.throws(() => validateEvidence(r, { ...files, [name]: Buffer.from('changed') }));
  }
  assert.throws(() => validateEvidence(r, { ...files, 'unexpected.txt': Buffer.from('x') }));
  const missing = { ...files };
  delete missing['smoke.log'];
  assert.throws(() => validateEvidence(r, missing));
});

test('even a hash-consistent fixture cannot approve wrong identity, failed smoke or critical scan', () => {
  for (const change of [
    ({ receipt }) => {
      receipt.deploymentAuthorized = true;
    },
    ({ receipt }) => {
      receipt.candidate.ref = record.runtimeRef;
    },
    ({ receipt }) => {
      receipt.publication.runAttempt = 2;
    },
    ({ files }) => {
      files['smoke.log'] = Buffer.from('AUTHZ_CANDIDATE_CONTAINER_SMOKE_PASS');
    },
    ({ files }) => {
      files['candidate.grype.json'] = bytes({
        matches: [{ vulnerability: { id: 'CVE-fixture', severity: 'Critical' } }],
        descriptor: { name: 'grype' },
      });
    },
    ({ files }) => {
      const base = JSON.parse(files['base-receipt.json']);
      base.source.commit = 'a'.repeat(40);
      files['base-receipt.json'] = bytes(base);
    },
  ]) {
    const f = fixture();
    change(f);
    const r = f.seal();
    assert.throws(() => validateEvidence(r, f.files));
  }
});
