import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { validateReview, compareReview, verifyHistoricalScan } from './residual-high-review.mjs';
const record = JSON.parse(
  readFileSync(new URL('../infra/release/residual-high-review.json', import.meta.url)),
);
function fixture() {
  return {
    descriptor: {
      name: 'grype',
      version: record.scannerVersion,
      db: { status: { built: record.databaseBuilt } },
    },
    source: { target: { imageID: record.scans.runtime.imageId } },
    matches: record.findings.flatMap((f) =>
      f.matches.map((m) => ({
        vulnerability: {
          id: f.id,
          severity: 'High',
          namespace: m.namespace,
          fix: { state: m.fixState },
        },
        artifact: { name: m.package, version: m.version, type: 'deb' },
      })),
    ),
  };
}
test('complete residual review remains explicitly unaccepted', () => {
  assert.equal(validateReview(record).length, 57);
  assert.equal(record.findings.length, 17);
  for (const change of [
    { deploymentAuthorized: true },
    { cutoverAuthorized: true },
    { status: 'accepted' },
    { findings: record.findings.slice(1) },
  ]) {
    assert.throws(() => validateReview({ ...record, ...change }));
  }
  const duplicated = structuredClone(record);
  duplicated.findings[0].matches[1] = duplicated.findings[0].matches[0];
  assert.throws(() => validateReview(duplicated));
});
test('exact inventory comparison is review only, never acceptance', () => {
  const r = compareReview(record, fixture());
  assert.equal(r.status, 'BASELINE_MATCH_REVIEW_ONLY');
  assert.equal(r.scan.severities.high, 57);
  assert.equal(r.deploymentAuthorized, false);
  assert.equal(r.cutoverAuthorized, false);
});
test('changed, missing, added or duplicate high, unknown or different DB require review', () => {
  for (const mutate of [
    (r) => r.matches.pop(),
    (r) => r.matches.push(structuredClone(r.matches[0])),
    (r) => {
      r.matches[0].artifact.version = 'different';
    },
    (r) => {
      r.matches[0].vulnerability.fix.state = 'fixed';
    },
    (r) => {
      r.matches[0].vulnerability.severity = 'Unknown';
    },
    (r) => {
      r.matches.push({ vulnerability: { id: 'CVE-2026-99999', severity: 'Unknown' } });
    },
    (r) => {
      r.descriptor.db.status.built = '2026-12-15T06:00:00Z';
    },
    (r) => {
      r.descriptor.version = '0.111.0';
    },
  ]) {
    const r = fixture();
    mutate(r);
    assert.equal(compareReview(record, r).status, 'REVIEW_REQUIRED');
  }
});
test('critical or ignored findings and malformed high rows are refused', () => {
  for (const mutate of [
    (r) => {
      r.matches[0].vulnerability.severity = 'Critical';
    },
    (r) => {
      r.ignoredMatches = [r.matches[0]];
    },
    (r) => {
      delete r.matches[0].artifact.version;
    },
    (r) => {
      delete r.descriptor.db;
    },
  ]) {
    const r = fixture();
    mutate(r);
    assert.throws(() => compareReview(record, r));
  }
});
test('historic local receipt comparison binds raw scan hash, role, identity and severity counts', () => {
  const r = fixture();
  for (const [severity, count] of [
    ['Medium', 52],
    ['Low', 12],
    ['Negligible', 53],
  ]) {
    for (let i = 0; i < count; i++)
      r.matches.push({ vulnerability: { id: 'fixture-' + i, severity } });
  }
  const bytes = Buffer.from(JSON.stringify(r));
  const review = structuredClone(record);
  review.scans.runtime.scanSha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(verifyHistoricalScan(review, 'runtime', bytes).status, 'BASELINE_MATCH_REVIEW_ONLY');
  assert.throws(() =>
    verifyHistoricalScan(review, 'runtime', Buffer.concat([bytes, Buffer.from(' ')])),
  );
  assert.throws(() => verifyHistoricalScan(review, 'migrate', bytes));
  assert.throws(() => verifyHistoricalScan(review, 'other', bytes));
});
