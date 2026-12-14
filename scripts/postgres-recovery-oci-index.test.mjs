import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  indexMediaType,
  parseIndex,
  validateChildDescriptor,
  validateIndexIdentity,
  validateFailedPublication,
} from './postgres-recovery-oci-index.mjs';
import { verifyRegistryManifest } from './postgres-recovery-publisher.mjs';

const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const record = read('infra/release/postgres-recovery-admission.json');
const evidence = read('infra/release/postgres-recovery-oci-index.json');
const manifestMedia = 'application/vnd.oci.image.manifest.v1+json';
const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const bytes = (value) => Buffer.from(JSON.stringify(value));
function fixture(patch = () => {}) {
  const runtimeBytes = bytes({
    schemaVersion: 2,
    mediaType: manifestMedia,
    config: {
      mediaType: 'application/vnd.oci.image.config.v1+json',
      digest: evidence.runtimeConfigDigest,
      size: 10,
    },
    layers: [{ digest: 'sha256:' + 'a'.repeat(64), size: 20 }],
  });
  const attestationBytes = bytes({
    schemaVersion: 2,
    mediaType: manifestMedia,
    config: {
      mediaType: 'application/vnd.oci.image.config.v1+json',
      digest: evidence.attestationConfigDigest,
      size: 10,
    },
    layers: [{ digest: 'sha256:' + 'b'.repeat(64), size: 20 }],
  });
  const runtime = {
    mediaType: manifestMedia,
    digest: hash(runtimeBytes),
    size: runtimeBytes.length,
    platform: { architecture: 'amd64', os: 'linux' },
  };
  const attestation = {
    mediaType: manifestMedia,
    digest: hash(attestationBytes),
    size: attestationBytes.length,
    platform: { architecture: 'unknown', os: 'unknown' },
    annotations: {
      'vnd.docker.reference.type': 'attestation-manifest',
      'vnd.docker.reference.digest': runtime.digest,
    },
  };
  const index = { schemaVersion: 2, mediaType: indexMediaType, manifests: [runtime, attestation] };
  const e = { ...evidence, runtimeDigest: runtime.digest, attestationDigest: attestation.digest };
  patch(index);
  const raw = bytes(index);
  e.indexDigest = hash(raw);
  return { raw, e, r: { ...record, imageId: e.indexDigest }, runtimeBytes, attestationBytes };
}
test('exact signed root, one runtime and its attestation child are required', () => {
  validateIndexIdentity(record, evidence);
  const f = fixture();
  const children = parseIndex(f.raw, f.e.indexDigest, indexMediaType, f.r, f.e);
  for (const [descriptor, body, config] of [
    [children.runtime, f.runtimeBytes, f.e.runtimeConfigDigest],
    [children.attestation, f.attestationBytes, f.e.attestationConfigDigest],
  ]) {
    validateChildDescriptor(body, descriptor.digest, manifestMedia, descriptor);
    assert.equal(
      verifyRegistryManifest(body, descriptor.digest, manifestMedia, config),
      descriptor.digest,
    );
    assert.throws(() =>
      validateChildDescriptor(
        Buffer.concat([body, Buffer.from(' ')]),
        descriptor.digest,
        manifestMedia,
        descriptor,
      ),
    );
    assert.throws(() =>
      verifyRegistryManifest(body, descriptor.digest, manifestMedia, 'sha256:' + 'f'.repeat(64)),
    );
  }
  assert.throws(() => parseIndex(f.raw, f.e.indexDigest, indexMediaType, record, f.e));
  assert.throws(() => parseIndex(f.raw, f.e.runtimeDigest, indexMediaType, f.r, f.e));
  assert.throws(() => parseIndex(f.raw, f.e.indexDigest, manifestMedia, f.r, f.e));
  assert.throws(() =>
    parseIndex(Buffer.concat([f.raw, Buffer.from(' ')]), f.e.indexDigest, indexMediaType, f.r, f.e),
  );
});
test('rejects incorrect platform, extra children and unrelated attestations even if root hash matches', () => {
  for (const patch of [
    (index) => {
      index.manifests[0].platform.architecture = 'arm64';
    },
    (index) => {
      index.manifests.push(index.manifests[0]);
    },
    (index) => {
      index.manifests[1].annotations['vnd.docker.reference.digest'] = 'sha256:' + 'a'.repeat(64);
    },
    (index) => {
      index.manifests.pop();
    },
  ]) {
    const f = fixture(patch);
    assert.throws(() => parseIndex(f.raw, f.e.indexDigest, indexMediaType, f.r, f.e));
  }
});
test('reconciliation binds only the exact failed publication and its preflight artifact', () => {
  const run = {
    id: Number(evidence.failedRunId),
    run_attempt: 1,
    head_sha: evidence.failedPublisherSha,
    head_branch: 'main',
    path: '.github/workflows/publish-postgres-recovery.yml',
    event: 'workflow_dispatch',
    repository: { full_name: record.repository, id: 1455816474 },
    head_repository: { full_name: record.repository },
    status: 'completed',
    conclusion: 'failure',
  };
  const artifact = {
    id: Number(evidence.failedPreflightArtifactId),
    name: 'postgres-recovery-publication-preflight-' + evidence.failedRunId + '-1',
    expired: false,
    digest: 'sha256:' + evidence.failedPreflightZipSha256,
    workflow_run: {
      id: run.id,
      head_sha: run.head_sha,
      head_branch: 'main',
      repository_id: 1455816474,
      head_repository_id: 1455816474,
    },
  };
  validateFailedPublication(record, evidence, run, artifact);
  assert.throws(() =>
    validateFailedPublication(record, evidence, { ...run, conclusion: 'success' }, artifact),
  );
  assert.throws(() =>
    validateFailedPublication(record, evidence, { ...run, run_attempt: 2 }, artifact),
  );
  assert.throws(() =>
    validateFailedPublication(record, evidence, run, { ...artifact, expired: true }),
  );
  assert.throws(() =>
    validateFailedPublication(record, evidence, run, { ...artifact, digest: evidence.indexDigest }),
  );
});
