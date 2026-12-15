import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'vitest';
import { admissionMode, validateRecord } from './authz-candidate-admission.mjs';
import {
  roles,
  validateVerifiedImages,
  verifyScanIdentity,
  validateScanIdentities,
  parsePerlInspection,
  summarize,
} from './sec05-independent-review.mjs';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../infra/release/' + name, import.meta.url)));
const record = read('authz-candidate-admission-sec05.json');
const baseline = read('residual-high-review.json');
const observed = read('sec05-scan-identities.json');
const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const absent =
  'UID=1000\nCAP_EFF=0\nNO_NEW_PRIVS=1\nPERL_MODULES_PACKAGE=absent\nMODULE_LOAD_INC=absent\nMODULE_LOAD_SEARCH=absent\nSEC05_PERL_INSPECTION_COMPLETE\n';

function fixture() {
  const images = Object.fromEntries(
    roles.map((role, index) => [
      role,
      'ghcr.io/' +
        record.repository +
        '-full-stack-' +
        role +
        '@sha256:' +
        String(index).repeat(64),
    ]),
  );
  images.runtime = record.runtimeRef;
  images.migrate = record.migrateRef;
  images.candidate = record.candidateRef;
  const admission = {
    status: 'VERIFIED_PUBLICATION_ONLY',
    sourceSha: record.sourceSha,
    candidateRef: record.candidateRef,
    images,
    deploymentAuthorized: false,
    cutoverAuthorized: false,
  };
  const identities = { ...structuredClone(observed), images: {} };
  const snapshots = Object.fromEntries(
    roles.map((role, index) => {
      const id = images[role].split('@')[1];
      const config = Buffer.from(JSON.stringify({ architecture: 'amd64', os: 'linux', role }));
      const configDigest = hash(config);
      const manifest = Buffer.from(
        JSON.stringify({
          schemaVersion: 2,
          config: { digest: configDigest },
          layers: [{ digest: 'sha256:' + String(index).repeat(64) }],
        }),
      );
      const manifestDigest = hash(manifest);
      identities.images[role] = {
        ref: images[role],
        dockerImageId: id,
        scanConfigDigest: configDigest,
        scanManifestDigest: manifestDigest,
      };
      return [
        role,
        {
          image: { id, os: 'linux', architecture: 'amd64', repoDigests: [images[role]] },
          report: {
            source: {
              type: 'image',
              target: {
                imageID: configDigest,
                manifestDigest,
                config: config.toString('base64'),
                manifest: manifest.toString('base64'),
                userInput: images[role],
                repoDigests: [images[role]],
                os: 'linux',
                architecture: 'amd64',
              },
            },
            descriptor: {
              name: 'grype',
              version: '0.110.0',
              db: {
                status: {
                  valid: true,
                  schemaVersion: 'v6.1.10',
                  built: baseline.databaseBuilt,
                  from: 'fixture',
                },
              },
            },
            matches: baseline.findings.flatMap((f) =>
              f.matches.map((m) => ({
                vulnerability: {
                  id: f.id,
                  severity: 'High',
                  namespace: m.namespace,
                  fix: { state: m.fixState },
                },
                artifact: { name: m.package, version: m.version },
              })),
            ),
          },
          perl: absent,
        },
      ];
    }),
  );
  return { admission, snapshots, identities };
}

test('historical admission remains default; SEC05 is explicit and pins the new publication', () => {
  assert.equal(admissionMode([]), 'historical');
  assert.equal(admissionMode(['--sec05']), 'sec05');
  assert.throws(() => admissionMode(['main']));
  assert.throws(() => admissionMode(['--sec05', 'other']));
  validateRecord(record);
  assert.equal(record.sourceSha, '3d8dcd8ba56e379eba56938ba9740cb42f3cd95c');
  assert.equal(record.artifactId, '16858976749');
  assert.equal(read('authz-candidate-admission.json').runId, '49415794180');
});

test('only verified immutable seven-role output is consumed', () => {
  const { admission } = fixture();
  assert.deepEqual(validateVerifiedImages(record, admission), admission.images);
  for (const mutate of [
    (a) => {
      a.deploymentAuthorized = true;
    },
    (a) => {
      a.cutoverAuthorized = true;
    },
    (a) => {
      a.sourceSha = 'main';
    },
    (a) => {
      a.images.web = a.images.web.split('@')[0] + ':latest';
    },
    (a) => {
      a.images.candidate = a.images.runtime;
    },
    (a) => {
      delete a.images.admin;
    },
    (a) => {
      a.images.other = a.images.web;
    },
  ]) {
    const copy = structuredClone(admission);
    mutate(copy);
    assert.throws(() => validateVerifiedImages(record, copy));
  }
});

test('module evidence is bounded to the inspected paths and controls', () => {
  assert.deepEqual(parsePerlInspection(absent), {
    modulesPackage: 'absent',
    defaultInc: 'absent',
    searchedPaths: 'absent',
  });
  assert.equal(
    parsePerlInspection(absent.replace('MODULE_LOAD_INC=absent', 'MODULE_LOAD_INC=present'))
      .defaultInc,
    'present',
  );
  for (const log of [
    absent.replace('UID=1000', 'UID=0'),
    absent.replace('CAP_EFF=0', 'CAP_EFF=1'),
    absent.replace('NO_NEW_PRIVS=1', 'NO_NEW_PRIVS=0'),
    absent.replace('MODULE_LOAD_SEARCH=absent', ''),
    absent.replace('SEC05_PERL_INSPECTION_COMPLETE', ''),
    absent.replace('MODULE_LOAD_INC=absent', 'MODULE_LOAD_INC=absent\nMODULE_LOAD_INC=present'),
  ])
    assert.throws(() => parsePerlInspection(log));
});

test('baseline comparison is evidence only; changed DB and Unknown remain review-required', () => {
  const { admission, snapshots, identities } = fixture();
  const result = summarize(record, admission, baseline, snapshots, identities);
  assert.equal(result.status, 'EVIDENCE_COLLECTED_BASELINE_MATCH');
  assert.equal(result.residualRiskAccepted, false);
  assert.equal(result.deploymentAuthorized, false);
  assert.equal(result.cutoverAuthorized, false);
  for (const snapshot of Object.values(snapshots))
    snapshot.report.descriptor.db.status.built = '2026-12-15T06:25:18Z';
  snapshots.candidate.report.matches.push({
    vulnerability: {
      id: 'CVE-2026-151128',
      severity: 'Unknown',
      namespace: 'debian:distro:debian:13',
      fix: { state: 'not-fixed' },
    },
    artifact: { name: 'perl-base', version: '5.40.1-6+deb13u1' },
  });
  snapshots.admin.perl = absent.replace('MODULE_LOAD_SEARCH=absent', 'MODULE_LOAD_SEARCH=present');
  const changed = summarize(record, admission, baseline, snapshots, identities);
  assert.equal(changed.status, 'EVIDENCE_COLLECTED_REVIEW_REQUIRED');
  assert.equal(changed.images.candidate.unknown[0].id, 'CVE-2026-151128');
  assert.equal(changed.images.candidate.comparison.scan.severities.high, 57);
  assert.equal(changed.images.candidate.comparison.scan.severities.unknown, 1);
  assert.equal(changed.images.admin.perl.searchedPaths, 'present');
  assert.equal(changed.residualRiskAccepted, false);
});

test('refuse mixed DB, substituted image, ignored/critical findings or missing evidence', () => {
  for (const mutate of [
    (s) => {
      s.admin.report.descriptor.db.status.from = 'different-db';
    },
    (s) => {
      s.web.report.descriptor.db.status.valid = false;
    },
    (s) => {
      s.web.report.source.target.imageID = s.admin.image.id;
    },
    (s) => {
      s.web.image.repoDigests = s.admin.image.repoDigests;
    },
    (s) => {
      s.candidate.report.ignoredMatches = [s.candidate.report.matches[0]];
    },
    (s) => {
      s.candidate.report.matches[0].vulnerability.severity = 'Critical';
    },
    (s) => {
      s.candidate.perl = '';
    },
    (s) => {
      delete s.admin;
    },
  ]) {
    const { admission, snapshots, identities } = fixture();
    mutate(snapshots);
    assert.throws(() => summarize(record, admission, baseline, snapshots, identities));
  }
});

test('reviewed Docker and Grype identities are different but both exact', () => {
  const refs = Object.fromEntries(
    Object.entries(observed.images).map(([role, entry]) => [role, entry.ref]),
  );
  validateScanIdentities(record, refs, observed);
  assert.equal(observed.observation.runId, '49509416297');
  assert.equal(observed.observation.artifactId, '16863643216');
  assert.equal(
    observed.images.runtime.scanConfigDigest,
    'sha256:c97ee40106857cb26cfffbd36440285bc3ca57cfb82eb5e3e739dffc3fd4eeaf',
  );
  assert.notEqual(observed.images.runtime.dockerImageId, observed.images.runtime.scanConfigDigest);
  const { snapshots, identities } = fixture();
  const { image, report } = snapshots.runtime;
  const expected = identities.images.runtime;
  assert.notEqual(image.id, report.source.target.imageID);
  assert.equal(
    verifyScanIdentity(expected, image, report).scanConfigDigest,
    expected.scanConfigDigest,
  );
  assert.equal(
    verifyScanIdentity(expected, { ...image, id: expected.scanConfigDigest }, report).imageId,
    expected.scanConfigDigest,
  );
  for (const mutate of [
    (r) => {
      r.source.target.config = Buffer.from('{}').toString('base64');
    },
    (r) => {
      r.source.target.manifest = Buffer.from('{}').toString('base64');
    },
    (r) => {
      r.source.target.manifestDigest = identities.images.admin.scanManifestDigest;
    },
    (r) => {
      r.source.target.userInput = identities.images.admin.ref;
    },
    (r) => {
      r.source.target.repoDigests = [identities.images.admin.ref];
    },
    (r) => {
      r.source.target.architecture = 'arm64';
    },
  ]) {
    const copy = structuredClone(report);
    mutate(copy);
    assert.throws(() => verifyScanIdentity(expected, image, copy));
  }
  assert.throws(() =>
    verifyScanIdentity(expected, { ...image, id: identities.images.admin.dockerImageId }, report),
  );
  const inconsistent = structuredClone(report);
  const wrong = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      config: { digest: identities.images.admin.scanConfigDigest },
    }),
  );
  inconsistent.source.target.manifest = wrong.toString('base64');
  inconsistent.source.target.manifestDigest = hash(wrong);
  assert.throws(() =>
    verifyScanIdentity({ ...expected, scanManifestDigest: hash(wrong) }, image, inconsistent),
  );
  assert.throws(() =>
    validateScanIdentities(record, refs, { ...observed, residualRiskAccepted: true }),
  );
  assert.throws(() => validateScanIdentities(record, { ...refs, admin: refs.web }, observed));
});
