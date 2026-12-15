// Read-only inventory comparison, not a waiver, VEX generator or admission gate.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGrype } from './release-supply-chain.mjs';
const key = (id, row) =>
  JSON.stringify([id, row.package, row.version, row.namespace, row.fixState]);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha = /^[a-f0-9]{64}$/;
export function validateReview(review) {
  assert.equal(review.schemaVersion, 1);
  assert.equal(review.status, 'reviewed-not-accepted');
  assert.equal(review.deploymentAuthorized, false);
  assert.equal(review.cutoverAuthorized, false);
  assert.equal(review.scope, 'unsigned-local-runtime-and-migrate-only');
  assert.equal(review.reviewDate, '2026-12-15');
  assert.equal(review.scannerVersion, '0.110.0');
  assert.equal(review.databaseBuilt, '2026-12-14T06:33:18Z');
  assert.deepEqual(Object.keys(review.scans).sort(), ['migrate', 'runtime']);
  for (const scan of Object.values(review.scans)) {
    assert.match(scan.imageId, /^sha256:[a-f0-9]{64}$/);
    assert.match(scan.scanSha256, sha);
    assert.equal(scan.severities.high, 57);
  }
  const ids = new Set();
  const keys = [];
  for (const finding of review.findings) {
    assert.match(finding.id, /^CVE-\d{4}-\d{4,}$/);
    assert.ok(!ids.has(finding.id));
    ids.add(finding.id);
    assert.equal(finding.tracker, 'https://security-tracker.debian.org/tracker/' + finding.id);
    assert.equal(finding.debianStatus, 'vulnerable');
    assert.ok(
      ['no-dsa-minor', 'no-dsa-point-release', 'open-unfixed', 'postponed-minor'].includes(
        finding.debianDisposition,
      ),
    );
    assert.ok(
      [
        'privilege-prerequisite-limited',
        'native-reachability-unresolved',
        'data-path-unresolved',
        'tool-prerequisite-limited',
        'module-not-found-local',
      ].includes(finding.assessment),
    );
    assert.ok(finding.sourcePackage && finding.notes && finding.issue && finding.matches.length);
    for (const row of finding.matches) {
      assert.equal(row.namespace, 'debian:distro:debian:13');
      assert.ok(row.package && row.version);
      assert.ok(['wont-fix', 'not-fixed'].includes(row.fixState));
      keys.push(key(finding.id, row));
    }
  }
  assert.equal(ids.size, 17);
  assert.equal(keys.length, 57);
  assert.equal(new Set(keys).size, keys.length);
  return keys.sort();
}
export function compareReview(review, report) {
  const expected = validateReview(review);
  const scan = validateGrype(report);
  assert.equal(
    report.ignoredMatches?.length ?? 0,
    0,
    'Ignored matches are not permitted in this review',
  );
  assert.equal(typeof report.descriptor.version, 'string');
  assert.equal(typeof report.descriptor.db?.status?.built, 'string');
  const observed = report.matches
    .filter((m) => m.vulnerability.severity?.toLowerCase() === 'high')
    .map((m) => {
      assert.ok(
        m.artifact?.name &&
          m.artifact?.version &&
          m.vulnerability.namespace &&
          m.vulnerability.fix?.state,
      );
      return key(m.vulnerability.id, {
        package: m.artifact.name,
        version: m.artifact.version,
        namespace: m.vulnerability.namespace,
        fixState: m.vulnerability.fix.state,
      });
    });
  const remaining = [...observed];
  const missing = [];
  for (const k of expected) {
    const at = remaining.indexOf(k);
    if (at === -1) missing.push(JSON.parse(k));
    else remaining.splice(at, 1);
  }
  const sameScanner =
    report.descriptor.version === review.scannerVersion &&
    report.descriptor.db.status.built === review.databaseBuilt;
  const matchesBaseline =
    sameScanner && !missing.length && !remaining.length && scan.severities.unknown === 0;
  return {
    status: matchesBaseline ? 'BASELINE_MATCH_REVIEW_ONLY' : 'REVIEW_REQUIRED',
    sameScanner,
    scan,
    missing,
    newOrChanged: remaining.map((k) => JSON.parse(k)),
    deploymentAuthorized: false,
    cutoverAuthorized: false,
  };
}
export function verifyHistoricalScan(review, role, bytes) {
  validateReview(review);
  assert.ok(Object.hasOwn(review.scans, role));
  const expected = review.scans[role];
  assert.equal(hash(bytes), expected.scanSha256);
  const report = JSON.parse(bytes);
  assert.equal(report.source?.target?.imageID, expected.imageId);
  const result = compareReview(review, report);
  assert.equal(result.status, 'BASELINE_MATCH_REVIEW_ONLY');
  assert.deepEqual(
    Object.fromEntries(Object.entries(result.scan.severities).filter(([, n]) => n > 0)),
    expected.severities,
  );
  return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, ...args] = process.argv.slice(2);
    const review = JSON.parse(
      readFileSync(new URL('../infra/release/residual-high-review.json', import.meta.url)),
    );
    let result;
    if (mode === 'verify-local' && args.length === 2)
      result = verifyHistoricalScan(review, args[0], readFileSync(args[1]));
    else if (mode === 'compare' && args.length === 1)
      result = compareReview(review, JSON.parse(readFileSync(args[0])));
    else throw new Error('Invalid arguments');
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'REVIEW_REQUIRED') process.exitCode = 2;
  } catch {
    console.error('Residual review input refused');
    process.exitCode = 1;
  }
}
