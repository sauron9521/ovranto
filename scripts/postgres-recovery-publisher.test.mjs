import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parse } from 'yaml';
import { packages } from './package-inventory.mjs';
import {
  candidateTag,
  validateRun,
  verifyImage,
  verifyRegistryManifest,
  assertAbsent,
  checkSecurity,
} from './postgres-recovery-publisher.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const record = JSON.parse(read('infra/release/postgres-recovery-admission.json'));
const review = JSON.parse(read('infra/release/postgres-recovery-security-review.json'));
const workflow = parse(read('.github/workflows/publish-postgres-recovery.yml'));
const job = workflow.jobs.publish;
const commands = job.steps.map((step) => step.run ?? '').join('\n');
const mediaType = 'application/vnd.oci.image.manifest.v1+json';
const hex = 'b'.repeat(64);
const candidate = {
  schemaVersion: 1,
  profile: 'inactive-postgres-recovery-candidate',
  repository: record.repository,
  sourceSha: record.sourceSha,
  runId: record.runId,
  runAttempt: record.runAttempt,
  imageId: record.imageId,
  tag: 'ovranto-postgres-recovery-candidate:' + record.sourceSha,
  deploymentAuthorized: false,
  registryPublicationAuthorized: false,
  sha256: { archive: hex, sbom: hex, scan: review.originalScanSha256, rehearsal: hex },
};
const scan = (matches = [], ignoredMatches = []) => ({
  descriptor: { name: 'grype' },
  matches,
  ignoredMatches,
});

test('requires exact reviewed candidate run and artifact metadata', () => {
  const run = {
    id: Number(record.runId),
    run_attempt: 1,
    path: '.github/workflows/release-postgres-recovery-candidate.yml',
    event: 'workflow_dispatch',
    head_branch: 'main',
    head_sha: record.sourceSha,
    repository: { full_name: record.repository, id: 1455816474 },
    head_repository: { full_name: record.repository },
    status: 'completed',
    conclusion: 'success',
  };
  const artifact = {
    id: Number(record.artifactId),
    name: 'postgres-recovery-candidate-' + record.sourceSha + '-' + record.runId + '-1',
    expired: false,
    digest: 'sha256:' + record.zipSha256,
    workflow_run: {
      id: Number(record.runId),
      head_sha: record.sourceSha,
      head_branch: 'main',
      repository_id: 1455816474,
      head_repository_id: 1455816474,
    },
  };
  validateRun(record, run, artifact);
  for (const patch of [
    { conclusion: 'failure' },
    { run_attempt: 2 },
    { head_branch: 'feature' },
    { path: 'other.yml' },
  ]) {
    assert.throws(() => validateRun(record, { ...run, ...patch }, artifact));
  }
  for (const patch of [
    { expired: true },
    { digest: 'sha256:' + hex },
    { name: 'other' },
    { workflow_run: { ...artifact.workflow_run, head_repository_id: 1 } },
  ]) {
    assert.throws(() => validateRun(record, run, { ...artifact, ...patch }));
  }
});

test('binds loaded Linux amd64 image and candidate tag', () => {
  const image = {
    Id: record.imageId,
    Os: 'linux',
    Architecture: 'amd64',
    Config: {
      Labels: {
        'org.opencontainers.image.revision': record.sourceSha,
        'org.opencontainers.image.source': 'https://github.com/' + record.repository,
        'org.ovranto.release.profile': 'inactive-postgres-recovery-candidate',
      },
    },
  };
  verifyImage(record, image);
  assert.throws(() => verifyImage(record, { ...image, Id: 'sha256:' + hex }));
  assert.throws(() => verifyImage(record, { ...image, Architecture: 'arm64' }));
  assert.throws(() => verifyImage(record, { ...image, Config: { Labels: {} } }));
  assert.equal(
    candidateTag(record),
    'sha-' + record.sourceSha + '-run-' + record.runId + '-attempt-1',
  );
  assert.throws(() => candidateTag({ ...record, packageName: 'ghcr.io/other/project' }));
});

test('accepts only a digest-verified single image manifest with exact config identity', () => {
  const body = {
    schemaVersion: 2,
    mediaType,
    config: {
      mediaType: 'application/vnd.oci.image.config.v1+json',
      digest: record.imageId,
      size: 123,
    },
    layers: [{ digest: 'sha256:' + hex, size: 42 }],
  };
  const bytes = Buffer.from(JSON.stringify(body));
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  assert.equal(verifyRegistryManifest(bytes, digest, mediaType, record.imageId), digest);
  assert.throws(() => verifyRegistryManifest(bytes, 'sha256:' + hex, mediaType, record.imageId));
  assert.throws(() => verifyRegistryManifest(bytes, digest, mediaType, 'sha256:' + hex));
  assert.throws(() =>
    verifyRegistryManifest(
      bytes,
      digest,
      'application/vnd.oci.image.index.v1+json',
      record.imageId,
    ),
  );
});

test('refuses existing tags and ambiguous registry errors', () => {
  assertAbsent(404, { errors: [{ code: 'MANIFEST_UNKNOWN' }] });
  assertAbsent(404, { errors: [{ code: 'NAME_UNKNOWN' }] });
  for (const status of [200, 401, 403, 429, 500]) assert.throws(() => assertAbsent(status, {}));
  assert.throws(() => assertAbsent(404, { errors: [{ code: 'DENIED' }] }));
  assert.throws(() => assertAbsent(404, {}));
});

test('current reviewed candidate is HOLD even if fresh scan becomes clean', () => {
  assert.equal(review.status, 'HOLD');
  assert.equal(checkSecurity(record, candidate, review, scan()).publicationAllowed, false);
  const approved = {
    ...review,
    status: 'APPROVED',
    rationale: 'Independent vendor and package advisory review documented for this exact image.',
    evidenceUrl: 'https://github.com/sauron9521/ovranto/issues/323',
  };
  assert.equal(checkSecurity(record, candidate, approved, scan()).publicationAllowed, true);
  assert.equal(
    checkSecurity(record, candidate, { ...approved, originalScanSha256: hex }, scan())
      .publicationAllowed,
    false,
  );
  assert.equal(
    checkSecurity(
      record,
      candidate,
      approved,
      scan([{ vulnerability: { id: 'CVE-test', severity: 'High' } }]),
    ).publicationAllowed,
    false,
  );
  assert.throws(() =>
    checkSecurity(
      record,
      candidate,
      approved,
      scan([{ vulnerability: { id: 'CVE-test', severity: 'Critical' } }]),
    ),
  );
  assert.throws(() => checkSecurity(record, candidate, approved, scan([], [{}])));
});

test('manual publisher defaults to verification, never deploys and retains recovery namespace outside retirement scope', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch.inputs.confirm.default, 'VERIFY_ONLY');
  assert.equal(workflow.concurrency.group, 'postgres-recovery-publication');
  assert.equal(
    job.if,
    "github.repository == 'sauron9521/ovranto' && github.ref == 'refs/heads/main'",
  );
  assert.match(commands, /require-release-ci\.sh "\$PUBLISHER_SHA"/);
  assert.match(commands, /require-release-ci\.sh "\$source"/);
  assert.match(commands, /gh attestation verify "\$file"/);
  assert.match(commands, /publicationAllowed == true/);
  assert.match(commands, /publisher\.mjs absent/);
  assert.match(commands, /docker push "\$tag"/);
  assert.doesNotMatch(commands, /\bssh\b|docker compose|docker build|\bDELETE\b/);
  const publish = job.steps.find((step) => step.id === 'published');
  assert.equal(publish.if, "inputs.confirm == 'PUBLISH_INACTIVE_RECOVERY'");
  for (const step of job.steps.filter((step) => step.uses?.startsWith('actions/attest@'))) {
    assert.equal(step.if, publish.if);
  }
  assert.ok(!packages.includes('ovranto-postgres-recovery'));
});
