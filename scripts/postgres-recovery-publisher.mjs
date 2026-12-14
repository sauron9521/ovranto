import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGrype, validateSpdx } from './release-supply-chain.mjs';
import { hashFile, validateAdmission } from './postgres-recovery-admission.mjs';
import { classifyRecoveryHigh } from './postgres-recovery-vex.mjs';
import {
  indexMediaType,
  parseIndex,
  validateChildDescriptor,
  validateFailedPublication,
} from './postgres-recovery-oci-index.mjs';

const name = 'ghcr.io/sauron9521/ovranto-postgres-recovery';
const namespace = name.slice('ghcr.io/'.length);
const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const media = [
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
];

export function candidateTag(record) {
  assert.equal(record.packageName, name);
  assert.match(record.sourceSha, sha);
  assert.match(record.runId, /^[1-9][0-9]{0,15}$/);
  assert.match(record.runAttempt, /^[1-9][0-9]{0,5}$/);
  return 'sha-' + record.sourceSha + '-run-' + record.runId + '-attempt-' + record.runAttempt;
}

export function validateRun(record, run, artifact) {
  assert.equal(String(run.id), record.runId);
  assert.equal(String(run.run_attempt), record.runAttempt);
  assert.equal(run.path, '.github/workflows/release-postgres-recovery-candidate.yml');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.head_sha, record.sourceSha);
  assert.equal(run.repository?.full_name, record.repository);
  assert.equal(run.head_repository?.full_name, record.repository);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  assert.equal(String(artifact.id), record.artifactId);
  assert.equal(
    artifact.name,
    'postgres-recovery-candidate-' +
      record.sourceSha +
      '-' +
      record.runId +
      '-' +
      record.runAttempt,
  );
  assert.equal(artifact.expired, false);
  assert.equal(artifact.digest, 'sha256:' + record.zipSha256);
  assert.equal(String(artifact.workflow_run?.id), record.runId);
  assert.equal(artifact.workflow_run?.head_sha, record.sourceSha);
  assert.equal(artifact.workflow_run?.head_branch, 'main');
  assert.equal(String(artifact.workflow_run?.repository_id), String(run.repository.id));
  assert.equal(String(artifact.workflow_run?.head_repository_id), String(run.repository.id));
}

export function verifyImage(record, image) {
  assert.equal(image.Id, record.imageId);
  assert.equal(image.Os, 'linux');
  assert.equal(image.Architecture, 'amd64');
  assert.equal(image.Config?.Labels?.['org.opencontainers.image.revision'], record.sourceSha);
  assert.equal(
    image.Config?.Labels?.['org.opencontainers.image.source'],
    'https://github.com/' + record.repository,
  );
  assert.equal(
    image.Config?.Labels?.['org.ovranto.release.profile'],
    'inactive-postgres-recovery-candidate',
  );
}

export function verifyRegistryManifest(bytes, headerDigest, contentType, imageId) {
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 1024 * 1024);
  assert.match(headerDigest, digest);
  assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), headerDigest);
  const manifest = JSON.parse(bytes.toString('utf8'));
  assert.equal(manifest.schemaVersion, 2);
  assert.ok(media.includes(contentType));
  assert.equal(manifest.mediaType, contentType);
  assert.equal(manifest.config?.digest, imageId);
  assert.ok(
    [
      'application/vnd.oci.image.config.v1+json',
      'application/vnd.docker.container.image.v1+json',
    ].includes(manifest.config.mediaType),
  );
  assert.ok(Number.isSafeInteger(manifest.config.size) && manifest.config.size > 0);
  assert.ok(Array.isArray(manifest.layers) && manifest.layers.length > 0);
  for (const layer of manifest.layers) {
    assert.match(layer.digest, digest);
    assert.ok(Number.isSafeInteger(layer.size) && layer.size >= 0);
  }
  assert.equal(manifest.subject, undefined);
  return headerDigest;
}

export function checkSecurity(record, manifest, review, fresh, sbom, now = Date.now()) {
  validateAdmission(record, manifest);
  const scan = validateGrype(fresh);
  assert.equal(fresh.ignoredMatches?.length ?? 0, 0);
  assert.ok(
    fresh.matches.every((m) =>
      ['critical', 'high', 'medium', 'low', 'negligible'].includes(
        String(m.vulnerability.severity).toLowerCase(),
      ),
    ),
  );
  validateSpdx(sbom);
  const vex = classifyRecoveryHigh(record, manifest, review, fresh, sbom, now);
  return { scan, vex, publicationAllowed: vex.reviewValid && vex.unresolvedHigh === 0 };
}

async function registryToken() {
  assert.ok(process.env.GH_TOKEN && process.env.GITHUB_ACTOR);
  const url = new URL('https://ghcr.io/token');
  url.searchParams.set('service', 'ghcr.io');
  url.searchParams.set('scope', 'repository:' + namespace + ':pull,push');
  const response = await fetch(url, {
    headers: {
      authorization:
        'Basic ' +
        Buffer.from(process.env.GITHUB_ACTOR + ':' + process.env.GH_TOKEN).toString('base64'),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200, 'Registry authentication failed');
  const body = await response.json();
  assert.ok(typeof body.token === 'string' && body.token.length > 0);
  return body.token;
}
async function registryManifest(ref, token) {
  assert.ok(digest.test(ref) || /^sha-[a-f0-9]{40}-run-[1-9][0-9]*-attempt-[1-9][0-9]*$/.test(ref));
  return fetch('https://ghcr.io/v2/' + namespace + '/manifests/' + ref, {
    headers: { authorization: 'Bearer ' + token, accept: [indexMediaType, ...media].join(', ') },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
}
export function assertAbsent(status, body) {
  assert.equal(status, 404, 'Tag already exists or registry lookup failed');
  assert.ok(
    Array.isArray(body?.errors) &&
      body.errors.length > 0 &&
      body.errors.every((e) => ['MANIFEST_UNKNOWN', 'NAME_UNKNOWN'].includes(e.code)),
    'Absence not established',
  );
}
async function readRegistryManifest(ref, token) {
  const response = await registryManifest(ref, token);
  assert.equal(response.status, 200, 'Manifest not available: ' + ref);
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    digest: response.headers.get('docker-content-digest'),
    mediaType: response.headers.get('content-type')?.split(';')[0],
  };
}

async function verifiedIndex(tag, token, record, evidence) {
  const root = await readRegistryManifest(tag, token);
  const children = parseIndex(root.bytes, root.digest, root.mediaType, record, evidence);
  const immutable = await readRegistryManifest(root.digest, token);
  parseIndex(immutable.bytes, immutable.digest, immutable.mediaType, record, evidence);
  assert.deepEqual(immutable.bytes, root.bytes);
  for (const [descriptor, config] of [
    [children.runtime, evidence.runtimeConfigDigest],
    [children.attestation, evidence.attestationConfigDigest],
  ]) {
    const child = await readRegistryManifest(descriptor.digest, token);
    validateChildDescriptor(child.bytes, child.digest, child.mediaType, descriptor);
    verifyRegistryManifest(child.bytes, child.digest, child.mediaType, config);
  }
  return root.digest;
}
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
async function main() {
  const [mode, ...args] = process.argv.slice(2);
  const record = await json('infra/release/postgres-recovery-admission.json');
  const tag = candidateTag(record);
  if (mode === 'metadata' && args.length === 2) {
    validateRun(record, await json(args[0]), await json(args[1]));
  } else if (mode === 'image' && args.length === 1) {
    verifyImage(record, (await json(args[0]))[0]);
  } else if (mode === 'security' && args.length === 1) {
    const dir = args[0];
    const manifest = await json('release/manifest.json');
    const result = checkSecurity(
      record,
      manifest,
      await json('infra/release/postgres-recovery-security-review.json'),
      await json(dir + '/fresh.grype.json'),
      await json(dir + '/fresh.spdx.json'),
    );
    await writeFile(dir + '/security.json', JSON.stringify(result) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(result));
  } else if (mode === 'absent' && args.length === 0) {
    const response = await registryManifest(tag, await registryToken());
    assert.equal(response.status, 404, 'Refusing existing tag or ambiguous registry lookup');
    assertAbsent(response.status, await response.json());
  } else if (mode === 'reconcile-metadata' && args.length === 2) {
    validateFailedPublication(
      record,
      await json('infra/release/postgres-recovery-oci-index.json'),
      await json(args[0]),
      await json(args[1]),
    );
  } else if (mode === 'receipt' && args.length === 1) {
    const evidence = await json('infra/release/postgres-recovery-oci-index.json');
    const token = await registryToken();
    const registryDigest = await verifiedIndex(tag, token, record, evidence);
    assert.ok(
      ['PUBLISH_INACTIVE_RECOVERY', 'RECONCILE_EXISTING_RECOVERY'].includes(process.env.CONFIRM),
    );

    assert.match(process.env.GITHUB_SHA, sha);
    assert.match(process.env.GITHUB_RUN_ID, /^[1-9][0-9]*$/);
    assert.match(process.env.GITHUB_RUN_ATTEMPT, /^[1-9][0-9]*$/);
    const receipt = {
      schemaVersion: 1,
      profile: 'inactive-postgres-recovery-publication',
      repository: record.repository,
      candidate: record,
      publisherSha: process.env.GITHUB_SHA,
      publisherRunId: process.env.GITHUB_RUN_ID,
      publisherRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
      registryRef: name + '@' + registryDigest,
      tag: name + ':' + tag,
      imageId: record.imageId,
      registryIndex: {
        digest: registryDigest,
        runtimeDigest: evidence.runtimeDigest,
        runtimeConfigDigest: evidence.runtimeConfigDigest,
        attestationDigest: evidence.attestationDigest,
      },
      publicationMode: process.env.CONFIRM,
      reconciledFailedRunId:
        process.env.CONFIRM === 'RECONCILE_EXISTING_RECOVERY' ? evidence.failedRunId : null,
      indexEvidenceSha256: await hashFile('infra/release/postgres-recovery-oci-index.json'),
      retention: 'HOLD_ALL',
      freshSbomSha256: await hashFile('publication/fresh.spdx.json'),
      freshScanSha256: await hashFile('publication/fresh.grype.json'),
      securityReviewSha256: await hashFile('infra/release/postgres-recovery-security-review.json'),
      securityDispositionSha256: await hashFile('publication/security.json'),
      candidateManifestSha256: await hashFile('release/manifest.json'),
      deploymentAuthorized: false,
    };
    await writeFile('publication/receipt.json', JSON.stringify(receipt, null, 2) + '\n', {
      flag: 'wx',
    });
    await appendFile(
      args[0],
      'name=' + name + '\ndigest=' + registryDigest + '\nref=' + receipt.registryRef + '\n',
    );
  } else throw new Error('Unknown publisher operation');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
