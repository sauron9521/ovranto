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
  sha256: {
    archive: hex,
    sbom: review.originalSbomSha256,
    scan: review.originalScanSha256,
    rehearsal: hex,
  },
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

const now = Date.parse('2026-12-15T12:00:00Z');
const purl = review.vex.matchedPackage;
const sshPackage = {
  name: 'libssh2',
  versionInfo: '1.11.1-r4',
  SPDXID: 'SPDXRef-libssh2',
  externalRefs: [
    { referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: purl },
  ],
};
const sbom = {
  spdxVersion: 'SPDX-2.3',
  SPDXID: 'SPDXRef-DOCUMENT',
  dataLicense: 'CC0-1.0',
  name: 'fixture',
  documentNamespace: 'https://example.invalid/sbom',
  packages: [sshPackage],
};
const high = {
  vulnerability: {
    id: 'CVE-2026-59850',
    severity: 'High',
    namespace: 'nvd:cpe',
    dataSource: 'https://nvd.nist.gov/vuln/detail/CVE-2026-59850',
    description: review.vex.description,
    fix: { versions: [], state: '' },
  },
  artifact: { name: 'libssh2', version: '1.11.1-r4', type: 'apk', purl },
  relatedVulnerabilities: [],
  matchDetails: [
    {
      type: 'cpe-match',
      matcher: 'apk-matcher',
      searchedBy: {
        namespace: 'nvd:cpe',
        cpes: ['cpe:2.3:a:libssh:libssh:1.11.1:*:*:*:*:*:*:*'],
        package: { name: 'libssh2', version: '1.11.1-r4' },
      },
      found: {
        vulnerabilityID: 'CVE-2026-59850',
        versionConstraint: 'none (unknown)',
        cpes: ['cpe:2.3:a:libssh:libssh:*:*:*:*:*:*:*:*'],
      },
    },
  ],
};
const evaluate = (matches, disposition = review, inventory = sbom, date = now) =>
  checkSecurity(record, candidate, disposition, scan(matches), inventory, date);

test('exact reviewed High match receives a disposition without altering raw report', () => {
  const input = scan([high]);
  const before = structuredClone(input);
  const result = checkSecurity(record, candidate, review, input, sbom, now);
  assert.equal(result.publicationAllowed, true);
  assert.equal(result.scan.severities.high, 1);
  assert.equal(result.vex.notAffectedHigh, 1);
  assert.equal(result.vex.unresolvedHigh, 0);
  assert.deepEqual(input, before);
  assert.equal(evaluate([]).publicationAllowed, true);
});
test('unreviewed or expired or changed identity holds even with zero High', () => {
  for (const patch of [
    { status: 'HOLD' },
    { imageId: 'sha256:' + hex },
    { sourceSha: 'f'.repeat(40) },
    { originalScanSha256: hex },
    { originalSbomSha256: hex },
  ]) {
    assert.equal(evaluate([], { ...review, ...patch }).publicationAllowed, false);
  }
  assert.equal(
    evaluate([high], review, sbom, Date.parse(review.vex.expiresAt)).publicationAllowed,
    false,
  );
  assert.equal(evaluate([high], review, sbom, Date.parse('2026-12-13')).publicationAllowed, false);
  for (const patch of [
    { status: 'affected' },
    { justification: 'vulnerable_code_not_in_execute_path' },
    { matchedPackage: 'pkg:apk/alpine/libssh@1' },
    { expiresAt: '2027-12-31T00:00:00Z' },
  ]) {
    assert.equal(
      evaluate([high], { ...review, vex: { ...review.vex, ...patch } }).publicationAllowed,
      false,
    );
  }
});
test('new High or duplicate or changed advisory remains blocking', () => {
  const other = { vulnerability: { id: 'CVE-new', severity: 'High' } };
  assert.equal(evaluate([high, other]).vex.unresolvedHigh, 1);
  assert.equal(evaluate([high, other]).publicationAllowed, false);
  assert.equal(evaluate([high, high]).publicationAllowed, false);
  for (const patch of [
    { artifact: { ...high.artifact, version: '1.11.2-r0' } },
    { artifact: { ...high.artifact, name: 'libssh' } },
    { artifact: { ...high.artifact, purl: 'pkg:apk/alpine/libssh@1.11.1-r4' } },
    { vulnerability: { ...high.vulnerability, description: 'Changed affected component' } },
    { vulnerability: { ...high.vulnerability, fix: { versions: ['1.12'], state: 'fixed' } } },
    { matchDetails: [] },
    { relatedVulnerabilities: [{ id: 'alias' }] },
  ])
    assert.equal(evaluate([{ ...high, ...patch }]).publicationAllowed, false);
  assert.throws(() => evaluate([{ vulnerability: { id: 'CVE-test', severity: 'Critical' } }]));
  assert.throws(() => evaluate([{ vulnerability: { id: 'CVE-test', severity: 'Unknown' } }]));
  assert.throws(() => checkSecurity(record, candidate, review, scan([], [{}]), sbom, now));
});
test('SBOM must corroborate exact package and absence of libssh', () => {
  for (const packages of [
    [{ ...sshPackage, versionInfo: '1.11.2-r0' }],
    [{ ...sshPackage, externalRefs: [] }],
    [sshPackage, { name: 'libssh', SPDXID: 'SPDXRef-libssh' }],
    [sshPackage, sshPackage],
  ]) {
    assert.equal(evaluate([high], review, { ...sbom, packages }).publicationAllowed, false);
  }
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
  assert.equal(
    publish.if,
    "inputs.confirm == 'PUBLISH_INACTIVE_RECOVERY' || inputs.confirm == 'RECONCILE_EXISTING_RECOVERY'",
  );
  const push = job.steps.find((step) => step.run?.includes('docker push "$tag"'));
  assert.equal(push.if, "inputs.confirm == 'PUBLISH_INACTIVE_RECOVERY'");
  const reconcile = job.steps.find((step) =>
    step.name?.startsWith('Verify prior partial publication'),
  );
  assert.equal(reconcile.if, "inputs.confirm == 'RECONCILE_EXISTING_RECOVERY'");
  assert.doesNotMatch(reconcile.run, /docker push|docker tag/);
  for (const step of job.steps.filter((step) => step.uses?.startsWith('actions/attest@'))) {
    assert.equal(step.if, publish.if);
  }
  assert.ok(!packages.includes('ovranto-postgres-recovery'));
});

test('both authorized signing paths authenticate GHCR after verified receipt, never in VERIFY_ONLY', () => {
  const receipt = job.steps.find((step) => step.id === 'published');
  const login = job.steps.find(
    (step) => step.name === 'Authenticate GHCR for verified OCI attestations',
  );
  const signers = job.steps.filter(
    (step) => step.uses?.startsWith('actions/attest@') && step.with?.['push-to-registry'] === true,
  );
  const gate =
    "inputs.confirm == 'PUBLISH_INACTIVE_RECOVERY' || inputs.confirm == 'RECONCILE_EXISTING_RECOVERY'";
  assert.ok(receipt && login);
  assert.equal(receipt.if, gate);
  assert.equal(login.if, gate);
  assert.equal(login.env.GH_TOKEN, '${{ github.token }}');
  assert.match(login.run, /set -euo pipefail/);
  assert.match(login.run, /publicationAllowed == true/);
  assert.match(login.run, /test -s publication\/receipt\.json/);
  assert.ok(
    login.run.includes(
      'printf \'%s\' "$GH_TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin',
    ),
  );
  assert.doesNotMatch(login.run, /docker (push|tag|build)/);
  assert.equal(login['continue-on-error'], undefined);
  assert.ok(job.steps.indexOf(receipt) < job.steps.indexOf(login));
  assert.equal(signers.length, 2);
  for (const signer of signers) {
    assert.equal(signer.if, gate);
    assert.ok(job.steps.indexOf(login) < job.steps.indexOf(signer));
  }
  assert.equal(job.steps.filter((step) => step.run?.includes('docker push "$tag"')).length, 1);
});
