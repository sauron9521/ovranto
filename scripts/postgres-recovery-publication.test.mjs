import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parse } from 'yaml';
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
  assert.throws(() =>
    validate(fixture(), { ...record, registryDigest: record.runtimeConfigDigest }),
  );
  assert.throws(() => validate(fixture(), record, { ...security, publicationAllowed: false }));
  assert.throws(() =>
    validate(fixture(), record, {
      ...security,
      vex: { ...security.vex, unresolvedHigh: 1 },
    }),
  );
});

const text = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflow = parse(text('.github/workflows/verify-postgres-recovery-physical-copy.yml'));
const job = workflow.jobs['physical-copy'];
const commands = job.steps.map((step) => step.run ?? '').join('\n');

test('synthetic copy workflow is manual, exact-main and read-only', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch.inputs.confirm.default, 'NO_TEST');
  assert.match(job.if, /github.ref == 'refs\/heads\/main'/);
  assert.match(job.if, /inputs.confirm == 'SYNTHETIC_PHYSICAL_COPY'/);
  assert.deepEqual(job.env, {
    VERIFIER_SHA: '${{ inputs.verifier_sha }}',
    CONFIRM: '${{ inputs.confirm }}',
  });
  const evidence = job.steps.find((step) =>
    step.name?.startsWith('Independently verify exact publication evidence'),
  );
  assert.deepEqual(evidence.env, { GH_TOKEN: '${{ github.token }}' });
  assert.deepEqual(job.permissions, {
    contents: 'read',
    actions: 'read',
    checks: 'read',
    packages: 'read',
    attestations: 'read',
  });
  assert.match(commands, /require-release-ci\.sh "\$VERIFIER_SHA"/);
  assert.match(commands, /require-release-ci\.sh "\$source"/);
  assert.match(commands, /--source-digest "\$source"/);
  assert.match(commands, /gh attestation verify publication-check\/receipt\.json/);
  assert.match(commands, /https:\/\/slsa.dev\/provenance\/v1 https:\/\/spdx.dev\/Document/);
  assert.match(commands, /sha256sum -c/);
  assert.doesNotMatch(commands, /docker (push|tag|compose)|\bssh\b|\bDELETE\b/);
  const upload = job.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(
    upload.with.name,
    'postgres-recovery-physical-copy-fixture-${{ github.run_id }}-${{ github.run_attempt }}',
  );
  assert.equal(upload.with.path, 'publication-check/');
});

test('copy fixtures accept no live input and use only synthetic isolated storage', () => {
  const wrapper = text('infra/recovery/pgbackrest/verify-physical-copy.sh');
  const source = text('infra/recovery/pgbackrest/physical-copy-source.sh');
  const target = text('infra/recovery/pgbackrest/physical-copy-target.sh');
  assert.ok(wrapper.includes(record.packageName + '@' + record.registryDigest));
  assert.match(wrapper, /\[\[ "\$#" == 0 \]\]/);
  assert.match(wrapper, /--network none --read-only/);
  assert.match(wrapper, /--cap-drop ALL/);
  assert.match(wrapper, /ovranto\.fixture/);
  assert.match(wrapper, /docker volume rm "\$volume"/);
  assert.doesNotMatch(wrapper, /--privileged|--network host|--publish|--env-file|docker exec/);
  assert.match(source, /pg_basebackup/);
  assert.match(source, /--wal-method=stream/);
  assert.match(source, /pg_verifybackup \/copy/);
  assert.match(target, /pg_verifybackup "\$PGDATA"/);
  assert.match(target, /Skipping initialization/);
  assert.match(target, /pg_control_system/);
  assert.match(target, /has_table_privilege/);
  assert.match(target, /SYNTHETIC_COPY_UID_LOCALE_ROLE_RESTART_PASS/);
});
