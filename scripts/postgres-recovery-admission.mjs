import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGrype, validateSpdx } from './release-supply-chain.mjs';

export const evidenceFiles = Object.freeze({
  archive: 'image.tar.gz',
  sbom: 'candidate.spdx.json',
  scan: 'candidate.grype.json',
  rehearsal: 'rehearsal.log',
});
const hex = /^[a-f0-9]{64}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const id = /^[1-9][0-9]*$/;
const repository = 'sauron9521/ovranto';

export async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export function validateAdmission(record, manifest) {
  assert.equal(record.schemaVersion, 1);
  assert.equal(record.repository, repository);
  assert.match(record.sourceSha, sha);
  assert.match(record.runId, id);
  assert.match(record.runAttempt, id);
  assert.match(record.artifactId, id);
  assert.match(record.zipSha256, hex);
  assert.match(record.imageId, digest);
  assert.equal(record.packageName, 'ghcr.io/sauron9521/ovranto-postgres-recovery');
  assert.equal(record.registryDigest, null, 'No OCI publication receipt yet');
  assert.equal(record.retention, 'HOLD_ALL');
  assert.equal(record.publicationAuthorized, false);
  assert.equal(record.deploymentAuthorized, false);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.profile, 'inactive-postgres-recovery-candidate');
  for (const key of ['repository', 'sourceSha', 'runId', 'runAttempt', 'imageId']) {
    assert.equal(manifest[key], record[key], 'Candidate identity mismatch: ' + key);
  }
  assert.equal(manifest.tag, 'ovranto-postgres-recovery-candidate:' + record.sourceSha);
  assert.equal(manifest.deploymentAuthorized, false);
  assert.equal(manifest.registryPublicationAuthorized, false);
  assert.deepEqual(Object.keys(manifest.sha256).sort(), Object.keys(evidenceFiles).sort());
  for (const key of Object.keys(evidenceFiles)) assert.match(manifest.sha256[key], hex);
}

export async function verifyEvidence(record, zipPath, directory) {
  assert.equal(await hashFile(zipPath), record.zipSha256, 'Archive hash mismatch');
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  validateAdmission(record, manifest);
  for (const [key, name] of Object.entries(evidenceFiles)) {
    assert.equal(
      await hashFile(join(directory, name)),
      manifest.sha256[key],
      name + ' hash mismatch',
    );
  }
  const sbom = validateSpdx(
    JSON.parse(await readFile(join(directory, evidenceFiles.sbom), 'utf8')),
  );
  const report = JSON.parse(await readFile(join(directory, evidenceFiles.scan), 'utf8'));
  const scan = validateGrype(report);
  assert.equal(report.ignoredMatches?.length ?? 0, 0, 'Scanner exclusions are not admitted');
  assert.ok(
    report.matches.every((m) =>
      ['critical', 'high', 'medium', 'low', 'negligible'].includes(
        String(m.vulnerability.severity).toLowerCase(),
      ),
    ),
    'Unclassified findings require review',
  );
  const rehearsal = await readFile(join(directory, evidenceFiles.rehearsal), 'utf8');
  assert.match(rehearsal, /^pgBackRest PASS:/m);
  assert.match(rehearsal, /^POSTGRES_ENTRYPOINT_UID_RESTART_PASS$/m);
  return {
    imageId: record.imageId,
    sbom,
    scan,
    publicationAuthorized: false,
    deploymentAuthorized: false,
  };
}

// This CLI validates content only. The operator must separately verify both attestations
// and extract the files from the verified GitHub ZIP in a private directory.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [recordPath, zipPath, directory] = process.argv.slice(2);
  assert.equal(process.argv.length, 5);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  console.log(JSON.stringify(await verifyEvidence(record, zipPath, directory)));
}
