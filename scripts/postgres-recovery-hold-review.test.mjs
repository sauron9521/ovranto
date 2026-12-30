import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { validateHoldSnapshot, verifyHoldScan } from './postgres-recovery-hold-review.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const dir = 'infra/release/postgres-recovery-candidates/52827263291/';
const admission = JSON.parse(read(dir + 'admission.json'));
const manifest = read(dir + 'manifest.json');
const inspection = read(dir + 'oci-static-verification.json');
const review = JSON.parse(read(dir + 'security-hold.json'));
const validate = (r = review, a = admission, m = manifest, i = inspection) =>
  validateHoldSnapshot(a, m, i, r);

test('new verified candidate is recorded separately and every High remains blocking', () => {
  assert.deepEqual(validate(), {
    status: 'HOLD',
    blockingHigh: 6,
    publicationAuthorized: false,
    deploymentAuthorized: false,
  });
  assert.equal(review.proposedNotAffectedHigh, 4);
  assert.equal(review.unresolvedHigh, 2);
  assert.equal(review.approvedHigh, 0);
  assert.deepEqual(
    review.findings
      .filter((f) => f.disposition === 'UNRESOLVED')
      .map((f) => [f.vulnerability, f.package]),
    [
      ['CVE-2026-120664', 'libcrypto3'],
      ['CVE-2026-120664', 'libssl3'],
    ],
  );
  assert.deepEqual(
    review.findings
      .filter((f) => f.disposition === 'PROPOSED_NOT_AFFECTED')
      .map((f) => f.vulnerability)
      .sort(),
    ['CVE-2026-157324', 'CVE-2026-157324', 'CVE-2026-157324', 'CVE-2026-59850'],
  );
  const old = JSON.parse(read('infra/release/postgres-recovery-admission.json'));
  const oldReview = JSON.parse(read('infra/release/postgres-recovery-security-review.json'));
  assert.notEqual(old.imageId, admission.imageId);
  assert.equal(oldReview.imageId, old.imageId);
  const publisher = read('scripts/postgres-recovery-publisher.mjs').toString();
  const workflow = read('.github/workflows/publish-postgres-recovery.yml').toString();
  assert.ok(publisher.includes('infra/release/postgres-recovery-admission.json'));
  assert.ok(publisher.includes('infra/release/postgres-recovery-security-review.json'));
  assert.ok(workflow.includes('infra/release/postgres-recovery-admission.json'));
  assert.ok(!publisher.includes(dir) && !workflow.includes(dir));
});

test('HOLD snapshot rejects identity changes, implicit approval and altered evidence', () => {
  for (const patch of [
    { status: 'APPROVED' },
    { publicationAuthorized: true },
    { deploymentAuthorized: true },
    { approvedHigh: 1 },
    { blockingHigh: 2 },
    { sourceSha: 'a'.repeat(40) },
    { imageId: 'sha256:' + 'a'.repeat(64) },
    { originalScanSha256: 'a'.repeat(64) },
    { manifestSha256: 'a'.repeat(64) },
    { staticInspectionSha256: 'a'.repeat(64) },
    { findings: [review.findings[0], ...review.findings.slice(0, -1)] },
    { findings: [{ ...review.findings[0], disposition: 'APPROVED' }, ...review.findings.slice(1)] },
  ]) {
    assert.throws(() => validate({ ...review, ...patch }));
  }
  assert.throws(() => validate(review, { ...admission, publicationAuthorized: true }));
  assert.throws(() => validate(review, admission, Buffer.concat([manifest, Buffer.from(' ')])));
  assert.throws(() =>
    validate(review, admission, manifest, Buffer.concat([inspection, Buffer.from(' ')])),
  );
});

test('raw scan must match exact High inventory and may not contain ignored or Critical findings', () => {
  const matches = review.findings.map((f) => ({
    vulnerability: {
      id: f.vulnerability,
      severity: 'High',
      namespace: f.namespace,
      dataSource: f.dataSource,
      fix: f.fix,
    },
    artifact: { name: f.package, version: f.version, purl: f.purl },
    matchDetails: f.matchDetails,
  }));
  const report = {
    descriptor: { name: 'grype', version: review.scannerVersion },
    matches: [
      ...matches,
      ...Array.from({ length: 7 }, (_, i) => ({
        vulnerability: { id: 'medium-fixture-' + i, severity: 'Medium' },
      })),
      { vulnerability: { id: 'low-fixture', severity: 'Low' } },
    ],
  };
  const check = (r) => {
    const bytes = Buffer.from(JSON.stringify(r));
    const originalScanSha256 = createHash('sha256').update(bytes).digest('hex');
    return verifyHoldScan({ ...review, originalScanSha256 }, bytes);
  };
  check(report);
  assert.throws(() => verifyHoldScan(review, Buffer.from(JSON.stringify(report))), /hash mismatch/);
  assert.throws(() => check({ ...report, ignoredMatches: [{}] }));
  assert.throws(
    () =>
      check({
        ...report,
        matches: [
          ...report.matches,
          { vulnerability: { id: 'critical-fixture', severity: 'Critical' } },
        ],
      }),
    /Critical/,
  );
  assert.throws(
    () => check({ ...report, matches: [matches[1], ...report.matches.slice(1)] }),
    /High match evidence changed/,
  );
});
