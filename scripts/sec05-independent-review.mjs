// Fresh scan comparison is evidence only: never an admission, VEX or waiver.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRecord } from './authz-candidate-admission.mjs';
import { compareReview } from './residual-high-review.mjs';

export const roles = ['runtime', 'migrate', 'landing', 'web', 'trainer', 'admin', 'candidate'];
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const digest = /^sha256:[a-f0-9]{64}$/;
const exactRoles = (value) => assert.deepEqual(Object.keys(value).sort(), [...roles].sort());

export function validateVerifiedImages(record, admission) {
  validateRecord(record);
  assert.equal(admission.status, 'VERIFIED_PUBLICATION_ONLY');
  assert.equal(admission.sourceSha, record.sourceSha);
  assert.equal(admission.candidateRef, record.candidateRef);
  assert.equal(admission.deploymentAuthorized, false);
  assert.equal(admission.cutoverAuthorized, false);
  exactRoles(admission.images);
  for (const role of roles) {
    const prefix =
      'ghcr.io/' +
      record.repository +
      (role === 'candidate' ? '-authz-candidate' : '-full-stack-' + role) +
      '@';
    const ref = admission.images[role];
    assert.ok(ref.startsWith(prefix) && digest.test(ref.slice(prefix.length)));
  }
  assert.equal(admission.images.runtime, record.runtimeRef);
  assert.equal(admission.images.migrate, record.migrateRef);
  assert.equal(admission.images.candidate, record.candidateRef);
  assert.equal(
    new Set(Object.values(admission.images).map((ref) => ref.split('@')[1])).size,
    roles.length,
  );
  return admission.images;
}

export function parsePerlInspection(log) {
  const lines = log.trim().split('\n');
  const one = (prefix) => {
    const values = lines
      .filter((line) => line.startsWith(prefix))
      .map((line) => line.slice(prefix.length));
    assert.equal(values.length, 1);
    return values[0];
  };
  assert.match(one('UID='), /^[1-9][0-9]*$/);
  assert.equal(one('CAP_EFF='), '0');
  assert.equal(one('NO_NEW_PRIVS='), '1');
  assert.equal(lines.at(-1), 'SEC05_PERL_INSPECTION_COMPLETE');
  const result = {
    modulesPackage: one('PERL_MODULES_PACKAGE='),
    defaultInc: one('MODULE_LOAD_INC='),
    searchedPaths: one('MODULE_LOAD_SEARCH='),
  };
  for (const value of Object.values(result)) assert.ok(['present', 'absent'].includes(value));
  return result;
}

// These are observed scanner representations, not registry manifest digests.
// Require the exact immutable publication, plus the reviewed scan identity;
// do not equate Docker inspect .Id with the scanner's config hash.
export function validateScanIdentities(record, refs, identities) {
  assert.equal(identities.schemaVersion, 1);
  assert.equal(identities.sourceSha, record.sourceSha);
  assert.equal(identities.deploymentAuthorized, false);
  assert.equal(identities.cutoverAuthorized, false);
  assert.equal(identities.residualRiskAccepted, false);
  for (const id of [
    identities.observation.runId,
    identities.observation.artifactId,
    identities.publicationSecurityArtifact.id,
  ])
    assert.match(id, /^[1-9][0-9]{0,15}$/);
  assert.equal(identities.observation.runAttempt, 1);
  assert.match(identities.observation.artifactDigest, digest);
  assert.match(identities.publicationSecurityArtifact.digest, digest);
  exactRoles(identities.images);
  for (const role of roles) {
    const entry = identities.images[role];
    assert.equal(entry.ref, refs[role]);
    assert.equal(entry.dockerImageId, entry.ref.split('@')[1]);
    assert.match(entry.scanConfigDigest, digest);
    assert.match(entry.scanManifestDigest, digest);
  }
  for (const key of ['scanConfigDigest', 'scanManifestDigest'])
    assert.equal(
      new Set(Object.values(identities.images).map((entry) => entry[key])).size,
      roles.length,
    );
  return identities.images;
}

function hashedJson(encoded, expected) {
  assert.equal(typeof encoded, 'string');
  const bytes = Buffer.from(encoded, 'base64');
  assert.ok(bytes.length > 0 && bytes.length <= 1024 * 1024);
  assert.equal(bytes.toString('base64'), encoded, 'Noncanonical base64 image evidence');
  assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), expected);
  return JSON.parse(bytes.toString('utf8'));
}

export function verifyScanIdentity(expected, image, report) {
  assert.match(image.id, digest);
  assert.ok(
    [expected.dockerImageId, expected.scanConfigDigest].includes(image.id),
    'Unexpected Docker identity',
  );
  assert.equal(image.os, 'linux');
  assert.equal(image.architecture, 'amd64');
  assert.ok(image.repoDigests.includes(expected.ref));
  assert.equal(report.source?.type, 'image');
  const target = report.source.target;
  assert.equal(target.userInput, expected.ref);
  assert.ok(target.repoDigests.includes(expected.ref));
  assert.equal(target.os, image.os);
  assert.equal(target.architecture, image.architecture);
  assert.equal(target.imageID, expected.scanConfigDigest);
  assert.equal(target.manifestDigest, expected.scanManifestDigest);
  const config = hashedJson(target.config, expected.scanConfigDigest);
  const manifest = hashedJson(target.manifest, expected.scanManifestDigest);
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.config.digest, expected.scanConfigDigest);
  assert.equal(config.os, image.os);
  assert.equal(config.architecture, image.architecture);
  return {
    imageId: image.id,
    scanConfigDigest: expected.scanConfigDigest,
    scanManifestDigest: expected.scanManifestDigest,
  };
}

export function summarize(record, admission, review, snapshots, identities) {
  const refs = validateVerifiedImages(record, admission);
  const expectedImages = validateScanIdentities(record, refs, identities);
  exactRoles(snapshots);
  let sharedDatabase;
  const images = {};
  for (const role of roles) {
    const { image, report, perl } = snapshots[role];
    const identity = verifyScanIdentity(expectedImages[role], image, report);
    const status = report.descriptor?.db?.status;
    assert.equal(report.descriptor.version, '0.110.0');
    assert.equal(status?.valid, true);
    const database = {
      scanner: report.descriptor.version,
      schema: status.schemaVersion,
      built: status.built,
      from: status.from,
    };
    for (const value of Object.values(database))
      assert.ok(typeof value === 'string' && value.length);
    if (sharedDatabase) assert.deepEqual(database, sharedDatabase, 'Mismatched scan database');
    else sharedDatabase = database;
    const comparison = compareReview(review, report);
    const unknown = report.matches
      .filter((m) => m.vulnerability.severity?.toLowerCase() === 'unknown')
      .map((m) => {
        const v = m.vulnerability;
        const a = m.artifact;
        assert.ok(v.id && v.namespace && v.fix?.state && a?.name && a.version);
        return {
          id: v.id,
          package: a.name,
          version: a.version,
          namespace: v.namespace,
          fixState: v.fix.state,
        };
      });
    const inspection = parsePerlInspection(perl);
    images[role] = {
      ref: refs[role],
      ...identity,
      comparison,
      unknown,
      perl: inspection,
    };
  }
  const reviewRequired = Object.values(images).some(
    ({ comparison, perl }) =>
      comparison.status === 'REVIEW_REQUIRED' || Object.values(perl).includes('present'),
  );
  return {
    status: reviewRequired
      ? 'EVIDENCE_COLLECTED_REVIEW_REQUIRED'
      : 'EVIDENCE_COLLECTED_BASELINE_MATCH',
    sourceSha: record.sourceSha,
    database: sharedDatabase,
    images,
    deploymentAuthorized: false,
    cutoverAuthorized: false,
    residualRiskAccepted: false,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [dir, ...extra] = process.argv.slice(2);
    assert.ok(dir && extra.length === 0);
    const record = json(
      new URL('../infra/release/authz-candidate-admission-sec05.json', import.meta.url),
    );
    const review = json(new URL('../infra/release/residual-high-review.json', import.meta.url));
    const admission = json(join(dir, 'admission.json'));
    const snapshots = Object.fromEntries(
      roles.map((role) => [
        role,
        {
          image: json(join(dir, role + '.image.json')),
          report: json(join(dir, role + '.grype.json')),
          perl: readFileSync(join(dir, role + '.perl.log'), 'utf8'),
        },
      ]),
    );
    const identities = json(
      new URL('../infra/release/sec05-scan-identities.json', import.meta.url),
    );
    console.log(
      JSON.stringify(summarize(record, admission, review, snapshots, identities), null, 2),
    );
  } catch (error) {
    console.error('SEC05 independent review refused:', error.message);
    process.exitCode = 1;
  }
}
