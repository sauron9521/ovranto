import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  evidenceFiles,
  hashFile,
  validateAdmission,
  verifyEvidence,
} from './postgres-recovery-admission.mjs';

const record = JSON.parse(
  await readFile(
    new URL('../infra/release/postgres-recovery-admission.json', import.meta.url),
    'utf8',
  ),
);
const manifest = {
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
  sha256: Object.fromEntries(Object.keys(evidenceFiles).map((key) => [key, 'a'.repeat(64)])),
};

test('reviewed candidate remains distinct from the application release and cannot deploy or publish', () => {
  validateAdmission(record, manifest);
  for (const patch of [
    { publicationAuthorized: true },
    { deploymentAuthorized: true },
    { retention: 'DELETE' },
    { registryDigest: record.imageId },
    { packageName: 'ghcr.io/sauron9521/ovranto' },
  ])
    assert.throws(() => validateAdmission({ ...record, ...patch }, manifest));
  for (const patch of [
    { sourceSha: 'a'.repeat(40) },
    { imageId: 'sha256:' + 'b'.repeat(64) },
    { runId: '1' },
    { runAttempt: '2' },
    { deploymentAuthorized: true },
    { registryPublicationAuthorized: true },
    { tag: 'latest' },
    { sha256: { archive: 'a'.repeat(64) } },
  ])
    assert.throws(() => validateAdmission(record, { ...manifest, ...patch }));
});

test('evidence hashes, critical findings, ignored findings and rehearsal gates fail closed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'recovery-admission-'));
  try {
    const zip = join(dir, 'candidate.zip');
    await writeFile(zip, 'synthetic zip identity');
    const fixtureRecord = { ...record, zipSha256: await hashFile(zip) };
    const m = structuredClone(manifest);
    const scan = { descriptor: { name: 'grype' }, matches: [] };
    const values = {
      archive: 'synthetic image',
      sbom: JSON.stringify({
        spdxVersion: 'SPDX-2.3',
        SPDXID: 'SPDXRef-DOCUMENT',
        dataLicense: 'CC0-1.0',
        name: 'test',
        documentNamespace: 'https://example.invalid',
        packages: [{ SPDXID: 'SPDXRef-pkg', name: 'test' }],
      }),
      scan: JSON.stringify(scan),
      rehearsal: 'pgBackRest PASS: synthetic\nPOSTGRES_ENTRYPOINT_UID_RESTART_PASS\n',
    };
    async function update(key, value) {
      const p = join(dir, evidenceFiles[key]);
      await writeFile(p, value);
      m.sha256[key] = await hashFile(p);
      await writeFile(join(dir, 'manifest.json'), JSON.stringify(m));
    }
    for (const [key, value] of Object.entries(values)) await update(key, value);
    assert.equal((await verifyEvidence(fixtureRecord, zip, dir)).deploymentAuthorized, false);
    await writeFile(join(dir, evidenceFiles.archive), 'tampered');
    await assert.rejects(verifyEvidence(fixtureRecord, zip, dir), /hash mismatch/);
    await update('archive', values.archive);
    await update(
      'scan',
      JSON.stringify({
        ...scan,
        matches: [{ vulnerability: { id: 'CVE-fixture', severity: 'Critical' } }],
      }),
    );
    await assert.rejects(verifyEvidence(fixtureRecord, zip, dir), /Critical/);
    await update('scan', JSON.stringify({ ...scan, ignoredMatches: [{}] }));
    await assert.rejects(verifyEvidence(fixtureRecord, zip, dir), /exclusions/);
    await update('scan', values.scan);
    await update('rehearsal', 'pgBackRest PASS: synthetic');
    await assert.rejects(verifyEvidence(fixtureRecord, zip, dir), /POSTGRES_ENTRYPOINT/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
