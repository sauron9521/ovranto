import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const indexMediaType = 'application/vnd.oci.image.index.v1+json';
const manifestMediaType = 'application/vnd.oci.image.manifest.v1+json';
const digestPattern = /^sha256:[a-f0-9]{64}$/;

export function validateIndexIdentity(record, evidence) {
  assert.equal(evidence.schemaVersion, 1);
  assert.equal(evidence.sourceSha, record.sourceSha);
  assert.equal(evidence.indexDigest, record.imageId);
  assert.equal(evidence.deploymentAuthorized, false);
  for (const key of [
    'indexDigest',
    'runtimeDigest',
    'runtimeConfigDigest',
    'attestationDigest',
    'attestationConfigDigest',
  ])
    assert.match(evidence[key], digestPattern);
  assert.equal(
    new Set([evidence.indexDigest, evidence.runtimeDigest, evidence.attestationDigest]).size,
    3,
  );
}

export function parseIndex(bytes, headerDigest, contentType, record, evidence) {
  validateIndexIdentity(record, evidence);
  assert.equal(contentType, indexMediaType);
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 1024 * 1024);
  assert.equal(headerDigest, evidence.indexDigest);
  assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), evidence.indexDigest);
  const index = JSON.parse(bytes.toString('utf8'));
  assert.equal(index.schemaVersion, 2);
  assert.equal(index.mediaType, indexMediaType);
  assert.equal(index.manifests?.length, 2);
  const runtime = index.manifests.find((m) => m.digest === evidence.runtimeDigest);
  const attestation = index.manifests.find((m) => m.digest === evidence.attestationDigest);
  assert.ok(runtime && attestation);
  for (const child of [runtime, attestation]) {
    assert.equal(child.mediaType, manifestMediaType);
    assert.ok(Number.isSafeInteger(child.size) && child.size > 0 && child.size <= 1024 * 1024);
  }
  assert.deepEqual(runtime.platform, { architecture: 'amd64', os: 'linux' });
  assert.deepEqual(attestation.platform, { architecture: 'unknown', os: 'unknown' });
  assert.equal(attestation.annotations?.['vnd.docker.reference.type'], 'attestation-manifest');
  assert.equal(attestation.annotations?.['vnd.docker.reference.digest'], runtime.digest);
  return { runtime, attestation };
}

export function validateChildDescriptor(bytes, headerDigest, contentType, descriptor) {
  assert.equal(contentType, manifestMediaType);
  assert.equal(headerDigest, descriptor.digest);
  assert.ok(Buffer.isBuffer(bytes));
  assert.equal(bytes.length, descriptor.size);
  assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), descriptor.digest);
}

export function validateFailedPublication(record, evidence, run, artifact) {
  validateIndexIdentity(record, evidence);
  assert.equal(String(run.id), evidence.failedRunId);
  assert.equal(String(run.run_attempt), evidence.failedRunAttempt);
  assert.equal(run.head_sha, evidence.failedPublisherSha);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.path, '.github/workflows/publish-postgres-recovery.yml');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.repository?.full_name, record.repository);
  assert.equal(run.head_repository?.full_name, record.repository);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'failure');
  assert.equal(String(artifact.id), evidence.failedPreflightArtifactId);
  assert.equal(
    artifact.name,
    'postgres-recovery-publication-preflight-' +
      evidence.failedRunId +
      '-' +
      evidence.failedRunAttempt,
  );
  assert.equal(artifact.expired, false);
  assert.equal(artifact.digest, 'sha256:' + evidence.failedPreflightZipSha256);
  assert.equal(String(artifact.workflow_run?.id), evidence.failedRunId);
  assert.equal(artifact.workflow_run?.head_sha, evidence.failedPublisherSha);
  assert.equal(artifact.workflow_run?.head_branch, 'main');
  assert.equal(String(artifact.workflow_run?.repository_id), String(run.repository.id));
  assert.equal(String(artifact.workflow_run?.head_repository_id), String(run.repository.id));
}
