// Manual exact-source publication only. No deployment or runtime selection.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertRepositoryContext, canonicalRepository } from './repository-identity.mjs';
import { targetAbsent, verifyRemoteImage } from './ghcr-promotion.mjs';
import { validateSpdx, validateGrype } from './release-supply-chain.mjs';
import { verifyAttestation } from './artifact-attestation.mjs';
import { executeSignedStagingCommand } from './full-stack-signed-staging.mjs';

const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const runId = /^[1-9][0-9]{0,15}$/;
const workflow = '.github/workflows/publish-authz-candidate.yml';
const files = ['base-receipt.json', 'candidate.spdx.json', 'candidate.grype.json', 'smoke.log'];
const read = (file) => readFileSync('release/' + file);
const json = (file) => JSON.parse(read(file));
const hashes = () =>
  Object.fromEntries(
    files.map((file) => [file, createHash('sha256').update(read(file)).digest('hex')]),
  );

export function publicationIdentity(env) {
  const repository = assertRepositoryContext(env);
  assert.equal(repository, canonicalRepository);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.CONFIRM, 'PUBLISH_AUTHZ_CANDIDATE');
  assert.match(env.SOURCE_SHA, sha);
  assert.equal(env.SOURCE_SHA, env.GITHUB_SHA);
  assert.match(env.PUBLISH_SHA, sha);
  for (const id of [
    env.RELEASE_RUN_ID,
    env.PUBLISH_RUN_ID,
    env.GITHUB_RUN_ID,
    env.GITHUB_RUN_ATTEMPT,
  ])
    assert.match(id, runId);
  assert.equal(new Set([env.RELEASE_RUN_ID, env.PUBLISH_RUN_ID, env.GITHUB_RUN_ID]).size, 3);
  const name = 'ghcr.io/' + repository + '-authz-candidate';
  // Unique workflow-run tag. A rerun never replaces an existing published tag.
  return {
    repository,
    sourceSha: env.SOURCE_SHA,
    run: env.GITHUB_RUN_ID,
    attempt: Number(env.GITHUB_RUN_ATTEMPT),
    name,
    tag: name + ':sha-' + env.SOURCE_SHA + '-run-' + env.GITHUB_RUN_ID,
  };
}

export function validateBaseReceipt(base, identity, env) {
  assert.equal(base.source?.repository, identity.repository);
  assert.equal(base.source?.commit, identity.sourceSha);
  assert.equal(base.source?.runId, env.RELEASE_RUN_ID);
  assert.equal(base.publication?.commit, env.PUBLISH_SHA);
  assert.equal(base.publication?.runId, env.PUBLISH_RUN_ID);
  for (const role of ['runtime', 'migrate']) {
    const prefix = 'ghcr.io/' + identity.repository + '-full-stack-' + role + '@';
    const ref = base.images?.[role]?.ref;
    assert.ok(
      typeof ref === 'string' && ref.startsWith(prefix) && digest.test(ref.slice(prefix.length)),
    );
    assert.match(base.images[role].id, digest);
  }
  assert.notEqual(base.images.runtime.id, base.images.migrate.id);
  return { runtime: base.images.runtime.ref, migrate: base.images.migrate.ref };
}

export function validateCandidateImage(image, identity, bases) {
  assert.match(image.Id, digest);
  assert.equal(image.Os, 'linux');
  assert.equal(image.Architecture, 'amd64');
  assert.equal(image.Config?.User, 'node');
  assert.equal(image.Config?.WorkingDir, '/rehearsal');
  assert.deepEqual(image.Config?.Entrypoint, [
    'node',
    '/app/test/support/authorization-candidate.entry.mjs',
  ]);
  assert.ok(!image.Config?.Cmd?.length);
  assert.deepEqual(image.Config?.Healthcheck?.Test, ['NONE']);
  const labels = image.Config.Labels;
  assert.equal(labels['org.opencontainers.image.revision'], identity.sourceSha);
  assert.equal(labels['org.opencontainers.image.base.name'], bases.runtime);
  assert.equal(labels['com.ovranto.image.role'], 'authz-candidate');
  assert.equal(labels['com.ovranto.image.scope'], 'isolated-rehearsal');
  assert.ok(!image.Config.Env.some((value) => value.startsWith('AUTHZ_CANDIDATE_REHEARSAL=')));
}

const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 600_000,
  }).trim();
const inspect = (ref) => JSON.parse(docker('image', 'inspect', ref, '--format', '{{json .}}'));

async function main() {
  const env = process.env;
  const identity = publicationIdentity(env);
  const bases = validateBaseReceipt(json('base-receipt.json'), identity, env);
  validateSpdx(json('candidate.spdx.json'));
  validateGrype(json('candidate.grype.json'));
  assert.ok(
    read('smoke.log').toString().split('\n').includes('AUTHZ_CANDIDATE_CONTAINER_SMOKE_PASS'),
  );
  const evidence = hashes();
  const mode = process.argv[2];
  if (mode === 'publish') {
    const local = 'ovranto-authz-candidate:' + identity.sourceSha;
    const image = inspect(local);
    validateCandidateImage(image, identity, bases);
    await targetAbsent(identity.tag, env.GITHUB_ACTOR, env.GH_TOKEN);
    docker('tag', local, identity.tag);
    docker('push', identity.tag);
    docker('pull', identity.tag);
    const published = inspect(identity.tag);
    validateCandidateImage(published, identity, bases);
    const ref = verifyRemoteImage(identity.tag, { id: image.Id }, identity.sourceSha, published);
    assert.notEqual(ref.split('@')[1], bases.runtime.split('@')[1]);
    assert.notEqual(ref.split('@')[1], bases.migrate.split('@')[1]);
    const receipt = {
      schemaVersion: 1,
      profile: 'isolated-authz-candidate',
      repository: identity.repository,
      sourceSha: identity.sourceSha,
      publication: { workflow, runId: identity.run, runAttempt: identity.attempt },
      base: {
        ...bases,
        releaseRunId: env.RELEASE_RUN_ID,
        publisherSha: env.PUBLISH_SHA,
        publishRunId: env.PUBLISH_RUN_ID,
      },
      candidate: { ref, imageId: image.Id },
      evidence,
      deploymentAuthorized: false,
      cutoverAuthorized: false,
    };
    writeFileSync('release/receipt.json', JSON.stringify(receipt, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    appendFileSync(
      env.GITHUB_OUTPUT,
      'name=' + identity.name + '\ndigest=' + ref.split('@')[1] + '\n',
    );
    return;
  }
  const receipt = json('receipt.json');
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.profile, 'isolated-authz-candidate');
  assert.equal(receipt.repository, identity.repository);
  assert.equal(receipt.sourceSha, identity.sourceSha);
  assert.deepEqual(receipt.publication, {
    workflow,
    runId: identity.run,
    runAttempt: identity.attempt,
  });
  assert.deepEqual(receipt.base, {
    ...bases,
    releaseRunId: env.RELEASE_RUN_ID,
    publisherSha: env.PUBLISH_SHA,
    publishRunId: env.PUBLISH_RUN_ID,
  });
  assert.deepEqual(receipt.evidence, evidence);
  assert.equal(receipt.deploymentAuthorized, false);
  assert.equal(receipt.cutoverAuthorized, false);
  assert.ok(
    receipt.candidate.ref.startsWith(identity.name + '@') &&
      digest.test(receipt.candidate.ref.split('@')[1]),
  );
  assert.match(receipt.candidate.imageId, digest);
  const verify = (subject, predicate) =>
    verifyAttestation(
      executeSignedStagingCommand,
      env.RUNNER_TEMP,
      identity.repository,
      identity.repository,
      subject,
      workflow,
      identity.sourceSha,
      identity.run,
      predicate,
      { workflows: [workflow], expectedAttempt: identity.attempt },
    );
  if (mode === 'verify-image') {
    for (const predicate of ['https://slsa.dev/provenance/v1', 'https://spdx.dev/Document/v2.3'])
      verify('oci://' + receipt.candidate.ref, predicate);
  } else if (mode === 'verify-receipt') {
    verify('release/receipt.json', 'https://slsa.dev/provenance/v1');
  } else throw new Error('Unknown candidate command');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error('AUTHZ candidate publication gate refused');
    process.exitCode = 1;
  });
}
