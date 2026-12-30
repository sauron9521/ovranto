import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAdmission, verifyEvidence } from './postgres-recovery-admission.mjs';
import { validateGrype } from './release-supply-chain.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha256 = /^[a-f0-9]{64}$/;
const sortFindings = (entries) =>
  [...entries].sort((a, b) =>
    (a.vulnerability + '|' + a.purl).localeCompare(b.vulnerability + '|' + b.purl),
  );
const findingKey = ({ vulnerability, purl }) => vulnerability + '|' + purl;

// Validate the evidence snapshot only. This is not a publication gate, VEX approval,
// attestation verifier or permission to use the image. Every High stays blocking.
export function validateHoldSnapshot(admission, manifestBytes, staticBytes, review) {
  const manifest = JSON.parse(manifestBytes);
  const inspection = JSON.parse(staticBytes);
  validateAdmission(admission, manifest);
  assert.equal(review.schemaVersion, 1);
  assert.equal(review.profile, 'inactive-postgres-recovery-security-hold');
  assert.equal(review.status, 'HOLD');
  for (const key of [
    'repository',
    'sourceSha',
    'runId',
    'runAttempt',
    'artifactId',
    'imageId',
    'zipSha256',
  ]) {
    assert.equal(review[key], admission[key], 'Review identity mismatch: ' + key);
  }
  assert.equal(review.publicationAuthorized, false);
  assert.equal(review.deploymentAuthorized, false);
  assert.equal(review.manifestSha256, hash(manifestBytes));
  assert.equal(review.staticInspectionSha256, hash(staticBytes));
  assert.equal(review.originalScanSha256, manifest.sha256.scan);
  assert.equal(review.originalSbomSha256, manifest.sha256.sbom);
  assert.match(review.attestationVerificationSha256, sha256);
  assert.match(review.diagnosticsZipSha256, sha256);
  assert.equal(inspection.sourceSha, admission.sourceSha);
  assert.equal(inspection.imageId, admission.imageId);
  assert.equal(inspection.binaryMatchToLocallyTestedImage, true);
  assert.match(inspection.busyboxSha256, sha256);
  assert.match(inspection.libssh2Sha256, sha256);
  assert.equal(review.ignoredMatches, 0);
  assert.equal(review.approvedHigh, 0);
  assert.equal(review.scanCounts.critical, 0);
  assert.equal(review.scanCounts.unknown, 0);
  assert.ok(review.findings.length > 0);
  assert.equal(new Set(review.findings.map(findingKey)).size, review.findings.length);
  assert.equal(review.scanCounts.high, review.findings.length);
  assert.equal(review.blockingHigh, review.findings.length);
  for (const finding of review.findings) {
    assert.ok(['PROPOSED_NOT_AFFECTED', 'UNRESOLVED'].includes(finding.disposition));
    assert.ok(finding.purl.startsWith('pkg:apk/alpine/'));
    assert.ok(finding.rationale.length > 80 && finding.references.length > 0);
  }
  assert.equal(
    review.proposedNotAffectedHigh,
    review.findings.filter((f) => f.disposition === 'PROPOSED_NOT_AFFECTED').length,
  );
  assert.equal(
    review.unresolvedHigh,
    review.findings.filter((f) => f.disposition === 'UNRESOLVED').length,
  );
  return {
    status: 'HOLD',
    blockingHigh: review.blockingHigh,
    publicationAuthorized: false,
    deploymentAuthorized: false,
  };
}

function scanIdentity(match) {
  const v = match.vulnerability;
  const p = match.artifact;
  return {
    vulnerability: v.id,
    package: p.name,
    version: p.version,
    purl: p.purl,
    namespace: v.namespace,
    dataSource: v.dataSource,
    fix: v.fix,
    matchDetails: match.matchDetails,
  };
}

export function verifyHoldScan(review, scanBytes) {
  assert.equal(review.originalScanSha256, hash(scanBytes), 'Recorded scan hash mismatch');
  const report = JSON.parse(scanBytes);
  const scan = validateGrype(report);
  assert.equal(report.descriptor.version, review.scannerVersion);
  assert.equal(report.ignoredMatches?.length ?? 0, 0);
  assert.deepEqual(scan.severities, review.scanCounts);
  assert.ok(
    report.matches.every((m) =>
      ['critical', 'high', 'medium', 'low'].includes(
        String(m.vulnerability.severity).toLowerCase(),
      ),
    ),
  );
  const high = report.matches
    .filter((m) => String(m.vulnerability.severity).toLowerCase() === 'high')
    .map(scanIdentity);
  const recorded = review.findings.map(
    ({ disposition, rationale, references, ...identity }) => identity,
  );
  assert.deepEqual(sortFindings(high), sortFindings(recorded), 'High match evidence changed');
}

// Both GitHub attestations must still be independently verified for the archive and manifest.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 5);
  const [snapshot, zip, evidence] = process.argv.slice(2);
  const read = (name) => readFile(join(snapshot, name));
  const admission = JSON.parse(await read('admission.json'));
  const review = JSON.parse(await read('security-hold.json'));
  const manifest = await read('manifest.json');
  const result = validateHoldSnapshot(
    admission,
    manifest,
    await read('oci-static-verification.json'),
    review,
  );
  assert.deepEqual(
    await readFile(join(evidence, 'manifest.json')),
    manifest,
    'Signed manifest differs from recorded bytes',
  );
  await verifyEvidence(admission, zip, evidence);
  verifyHoldScan(review, await readFile(join(evidence, 'candidate.grype.json')));
  console.log(JSON.stringify(result));
}
