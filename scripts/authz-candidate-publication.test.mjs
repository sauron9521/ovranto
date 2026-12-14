import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parse } from 'yaml';
import {
  publicationIdentity,
  validateBaseReceipt,
  validateCandidateImage,
} from './authz-candidate-publication.mjs';

const sourceSha = 'a'.repeat(40);
const env = {
  GITHUB_REPOSITORY: 'sauron9521/ovranto',
  GITHUB_REPOSITORY_ID: '1455816474',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  CONFIRM: 'PUBLISH_AUTHZ_CANDIDATE',
  SOURCE_SHA: sourceSha,
  GITHUB_SHA: sourceSha,
  PUBLISH_SHA: 'b'.repeat(40),
  RELEASE_RUN_ID: '101',
  PUBLISH_RUN_ID: '102',
  GITHUB_RUN_ID: '103',
  GITHUB_RUN_ATTEMPT: '1',
};
const makeBase = () => ({
  source: { repository: env.GITHUB_REPOSITORY, commit: sourceSha, runId: '101' },
  publication: { commit: env.PUBLISH_SHA, runId: '102' },
  images: Object.fromEntries(
    ['runtime', 'migrate'].map((role, index) => [
      role,
      {
        ref:
          'ghcr.io/sauron9521/ovranto-full-stack-' +
          role +
          '@sha256:' +
          String(index + 1).repeat(64),
        id: 'sha256:' + String(index + 3).repeat(64),
      },
    ]),
  ),
});
const identity = publicationIdentity(env);
const bases = validateBaseReceipt(makeBase(), identity, env);
const makeImage = () => ({
  Id: 'sha256:' + '5'.repeat(64),
  Os: 'linux',
  Architecture: 'amd64',
  Config: {
    User: 'node',
    WorkingDir: '/rehearsal',
    Entrypoint: ['node', '/app/test/support/authorization-candidate.entry.mjs'],
    Cmd: [],
    Healthcheck: { Test: ['NONE'] },
    Env: ['NODE_ENV=test'],
    Labels: {
      'org.opencontainers.image.revision': sourceSha,
      'org.opencontainers.image.base.name': bases.runtime,
      'com.ovranto.image.role': 'authz-candidate',
      'com.ovranto.image.scope': 'isolated-rehearsal',
    },
  },
});

test('publication is manual and exact-source, canonical repository only', () => {
  assert.equal(
    identity.tag,
    'ghcr.io/sauron9521/ovranto-authz-candidate:sha-' + sourceSha + '-run-103',
  );
  for (const override of [
    { CONFIRM: 'NO_PUBLISH' },
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REPOSITORY_ID: '1' },
    { GITHUB_REPOSITORY: 'sauron9521/gym-platform' },
    { SOURCE_SHA: 'c'.repeat(40) },
    { PUBLISH_SHA: 'main' },
    { RELEASE_RUN_ID: '103' },
    { PUBLISH_RUN_ID: 'bad' },
    { GITHUB_RUN_ATTEMPT: '0' },
  ])
    assert.throws(() => publicationIdentity({ ...env, ...override }));
});

test('base receipt must bind exact source, publication and distinct canonical digest images', () => {
  assert.equal(bases.runtime, makeBase().images.runtime.ref);
  for (const mutate of [
    (base) => {
      base.source.commit = 'b'.repeat(40);
    },
    (base) => {
      base.publication.runId = '999';
    },
    (base) => {
      base.images.runtime.ref = 'ghcr.io/sauron9521/ovranto-full-stack-runtime:latest';
    },
    (base) => {
      base.images.migrate.ref = base.images.runtime.ref;
    },
    (base) => {
      base.images.runtime.id = base.images.migrate.id;
    },
    (base) => {
      base.source.repository = 'foreign/repo';
    },
  ]) {
    const base = makeBase();
    mutate(base);
    assert.throws(() => validateBaseReceipt(base, identity, env));
  }
});

test('candidate image rejects production entrypoint, wrong base, root and automatic opt-in', () => {
  validateCandidateImage(makeImage(), identity, bases);
  for (const mutate of [
    (image) => {
      image.Config.User = 'root';
    },
    (image) => {
      image.Config.Entrypoint = ['node', 'dist/main.js'];
    },
    (image) => {
      image.Config.Cmd = ['serve'];
    },
    (image) => {
      image.Config.WorkingDir = '/app';
    },
    (image) => {
      image.Config.Env.push('AUTHZ_CANDIDATE_REHEARSAL=1');
    },
    (image) => {
      image.Config.Labels['org.opencontainers.image.base.name'] = bases.migrate;
    },
    (image) => {
      image.Config.Labels['org.opencontainers.image.revision'] = 'b'.repeat(40);
    },
    (image) => {
      image.Architecture = 'arm64';
    },
  ]) {
    const image = makeImage();
    mutate(image);
    assert.throws(() => validateCandidateImage(image, identity, bases));
  }
});

test('workflow verifies bases and smoke, scans before publishing and attests exact digest and receipt', () => {
  const workflow = parse(
    readFileSync(
      new URL('../.github/workflows/publish-authz-candidate.yml', import.meta.url),
      'utf8',
    ),
  );
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch.inputs.confirm.default, 'NO_PUBLISH');
  const job = workflow.jobs.publish;
  assert.equal(
    job.if,
    "github.repository == 'sauron9521/ovranto' && github.ref == 'refs/heads/main'",
  );
  assert.equal(job['runs-on'], 'ubuntu-latest');
  const steps = job.steps;
  const find = (pattern) => steps.findIndex((step) => pattern.test(step.name ?? ''));
  assert.ok(find(/Require exact/) < find(/Build and smoke/));
  assert.ok(find(/Build and smoke/) < find(/Scan candidate/));
  assert.ok(find(/Scan candidate/) < find(/Validate scan and publish/));
  assert.ok(find(/Verify candidate OCI/) < find(/Attest candidate receipt/));
  assert.ok(find(/Verify signed candidate receipt/) < find(/Preserve signed candidate receipt/));
  assert.equal(steps[find(/Scan candidate/)].with['severity-cutoff'], 'critical');
  assert.equal(steps[find(/Scan candidate/)].with['fail-build'], true);
  assert.equal(steps[find(/Preserve diagnostic/)].if, 'always()');
  for (const step of steps.slice(find(/Validate scan and publish/))) {
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
  assert.ok(steps.filter((step) => step.uses).every((step) => /@[a-f0-9]{40}$/.test(step.uses)));
  assert.doesNotMatch(steps.map((step) => step.run ?? '').join('\n'), /docker compose|\bssh\b/);
});
