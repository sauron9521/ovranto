// Verification-only consumer. Never pulls or runs images, writes registry state,
// connects to staging, or grants execution/deployment authority.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRepository, canonicalRepository, repositoryId } from './repository-identity.mjs';
import { verifyAttestation } from './artifact-attestation.mjs';
import { executeSignedStagingCommand, validatePublisherRun } from './full-stack-signed-staging.mjs';
import {
  identity,
  validateRun,
  validateManifest,
  validateReceipt,
  builder,
  publisher,
} from './full-stack-release.mjs';
import { validateSpdx, validateGrype } from './release-supply-chain.mjs';

const workflow = '.github/workflows/publish-authz-candidate.yml';
const sha = /^[a-f0-9]{40}$/;
const hash = /^[a-f0-9]{64}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const runId = /^[1-9][0-9]{0,15}$/;
const evidence = ['base-receipt.json', 'candidate.spdx.json', 'candidate.grype.json', 'smoke.log'];
const names = ['receipt.json', ...evidence].sort();
const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const json = (bytes) => JSON.parse(bytes.toString('utf8'));
export function validateRecord(record) {
  assert.equal(record.schemaVersion, 1);
  assert.equal(record.repository, canonicalRepository);
  assert.match(record.sourceSha, sha);
  assert.match(record.publisherSha, sha);
  for (const id of [record.runId, record.artifactId, record.releaseRunId, record.publishRunId])
    assert.match(id, runId);
  assert.equal(new Set([record.runId, record.releaseRunId, record.publishRunId]).size, 3);
  assert.ok(Number.isSafeInteger(record.runAttempt) && record.runAttempt > 0);
  assert.match(record.artifactDigest, digest);
  assert.match(record.receiptSha256, hash);
  assert.match(record.candidateImageId, digest);
  for (const [field, suffix] of [
    ['candidateRef', '-authz-candidate'],
    ['runtimeRef', '-full-stack-runtime'],
    ['migrateRef', '-full-stack-migrate'],
  ]) {
    const prefix = 'ghcr.io/' + canonicalRepository + suffix + '@';
    assert.ok(record[field].startsWith(prefix) && digest.test(record[field].slice(prefix.length)));
  }
  assert.equal(
    new Set(
      [record.candidateRef, record.runtimeRef, record.migrateRef].map((ref) => ref.split('@')[1]),
    ).size,
    3,
  );
  assert.equal(record.deploymentAuthorized, false);
  assert.equal(record.cutoverAuthorized, false);
  return record;
}

export function validateMetadata(record, run, artifact) {
  validateRecord(record);
  assertRepository(run.repository, record.repository);
  assertRepository(run.head_repository, record.repository);
  assert.equal(String(run.id), record.runId);
  assert.equal(run.run_attempt, record.runAttempt);
  assert.equal(run.path, workflow);
  assert.equal(run.head_sha, record.sourceSha);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  assert.equal(String(artifact.id), record.artifactId);
  assert.equal(artifact.name, 'authz-candidate-digest-' + record.runId + '-' + record.runAttempt);
  assert.equal(artifact.expired, false);
  assert.equal(artifact.digest, record.artifactDigest);
  assert.equal(String(artifact.workflow_run?.id), record.runId);
  assert.equal(artifact.workflow_run?.head_sha, record.sourceSha);
  assert.equal(artifact.workflow_run?.head_branch, 'main');
  assert.equal(artifact.workflow_run?.repository_id, repositoryId);
  assert.equal(artifact.workflow_run?.head_repository_id, repositoryId);
}

export function validateEvidence(record, files) {
  validateRecord(record);
  exact(files, names);
  assert.equal(fingerprint(files['receipt.json']), record.receiptSha256);
  const receipt = json(files['receipt.json']);
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.profile, 'isolated-authz-candidate');
  assert.equal(receipt.repository, record.repository);
  assert.equal(receipt.sourceSha, record.sourceSha);
  assert.deepEqual(receipt.publication, {
    workflow,
    runId: record.runId,
    runAttempt: record.runAttempt,
  });
  assert.deepEqual(receipt.base, {
    runtime: record.runtimeRef,
    migrate: record.migrateRef,
    releaseRunId: record.releaseRunId,
    publisherSha: record.publisherSha,
    publishRunId: record.publishRunId,
  });
  assert.deepEqual(receipt.candidate, {
    ref: record.candidateRef,
    imageId: record.candidateImageId,
  });
  assert.equal(receipt.deploymentAuthorized, false);
  assert.equal(receipt.cutoverAuthorized, false);
  assert.deepEqual(
    receipt.evidence,
    Object.fromEntries(evidence.map((name) => [name, fingerprint(files[name])])),
  );
  const base = json(files['base-receipt.json']);
  assert.equal(base.source?.repository, record.repository);
  assert.equal(base.source?.commit, record.sourceSha);
  assert.equal(base.source?.runId, record.releaseRunId);
  assert.equal(base.publication?.commit, record.publisherSha);
  assert.equal(base.publication?.runId, record.publishRunId);
  assert.equal(base.images?.runtime?.ref, record.runtimeRef);
  assert.equal(base.images?.migrate?.ref, record.migrateRef);
  const sbom = validateSpdx(json(files['candidate.spdx.json']));
  const scan = validateGrype(json(files['candidate.grype.json']));
  assert.equal(
    files['smoke.log'].toString('utf8').trim(),
    '/health/live 200\n/health/ready 200\n/v1/users/me 401\nAUTHZ_CANDIDATE_CONTAINER_SMOKE_PASS',
  );
  return { base, sbom, scan };
}
function readExact(dir, expected) {
  assert.deepEqual(readdirSync(dir).sort(), [...expected].sort());
  return Object.fromEntries(
    expected.map((name) => {
      const path = join(dir, name);
      const stat = lstatSync(path);
      assert.ok(
        stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 16 * 1024 * 1024,
      );
      return [name, readFileSync(path)];
    }),
  );
}
const gh = (...args) => executeSignedStagingCommand('gh', args);
const get = (repo, path) => JSON.parse(gh('api', 'repos/' + repo + path));
export function admissionMode(args) {
  assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--sec05'));
  return args.length === 1 ? 'sec05' : 'historical';
}

async function main() {
  const mode = admissionMode(process.argv.slice(2));
  const record = validateRecord(
    JSON.parse(
      readFileSync(
        new URL(
          mode === 'sec05'
            ? '../infra/release/authz-candidate-admission-sec05.json'
            : '../infra/release/authz-candidate-admission.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  assert.ok(!process.env.GH_HOST || process.env.GH_HOST === 'github.com');
  const repo = record.repository;
  assertRepository(get(repo, ''), repo);
  validateMetadata(
    record,
    get(repo, '/actions/runs/' + record.runId),
    get(repo, '/actions/artifacts/' + record.artifactId),
  );
  const source = identity(repo, record.sourceSha, record.releaseRunId);
  validateRun(get(repo, '/actions/runs/' + record.releaseRunId), source);
  validatePublisherRun(
    get(repo, '/actions/runs/' + record.publishRunId),
    repo,
    record.publisherSha,
    record.publishRunId,
  );
  const dir = mkdtempSync(join(tmpdir(), 'authz-admission-'));
  try {
    const archive = execFileSync(
      'gh',
      ['api', 'repos/' + repo + '/actions/artifacts/' + record.artifactId + '/zip'],
      { maxBuffer: 32 * 1024 * 1024, timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    assert.equal('sha256:' + fingerprint(archive), record.artifactDigest);
    const zip = join(dir, 'candidate.zip');
    writeFileSync(zip, archive, { mode: 0o600, flag: 'wx' });
    const candidateDir = join(dir, 'candidate');
    // Extract only exact names and regular bounded files; no archive paths are trusted.
    execFileSync(
      'python3',
      [
        '-c',
        `
import sys, zipfile, stat
from pathlib import Path
path, dest, *expected = sys.argv[1:]
out = Path(dest)
out.mkdir(mode=0o700)
with zipfile.ZipFile(path) as z:
    assert sorted(z.namelist()) == sorted(expected)
    for name in expected:
        info = z.getinfo(name)
        assert not stat.S_ISLNK(info.external_attr >> 16)
        assert 0 < info.file_size <= 16 * 1024 * 1024
        with (out / name).open("xb") as f:
            f.write(z.read(name))
`,
        zip,
        candidateDir,
        ...names,
      ],
      { timeout: 30000 },
    );
    const checked = validateEvidence(record, readExact(candidateDir, names));
    const verify = (subject, signer, commit, run, predicate, attempt) =>
      verifyAttestation(
        executeSignedStagingCommand,
        dir,
        repo,
        repo,
        subject,
        signer,
        commit,
        run,
        predicate,
        { workflows: [workflow, builder, publisher], expectedAttempt: attempt },
      );
    const slsa = 'https://slsa.dev/provenance/v1';
    const spdx = 'https://spdx.dev/Document/v2.3';
    verify(
      join(candidateDir, 'receipt.json'),
      workflow,
      record.sourceSha,
      record.runId,
      slsa,
      record.runAttempt,
    );
    for (const predicate of [slsa, spdx])
      verify(
        'oci://' + record.candidateRef,
        workflow,
        record.sourceSha,
        record.runId,
        predicate,
        record.runAttempt,
      );
    // The embedded base receipt was reserialized by the candidate publisher.
    // Independently download the original signed base receipt and manifest and
    // compare their validated content, not the reserialized byte representation.
    const baseDir = join(dir, 'base');
    gh(
      'run',
      'download',
      record.publishRunId,
      '--repo',
      repo,
      '--name',
      'full-stack-digests-' + record.sourceSha + '-' + record.releaseRunId,
      '--dir',
      baseDir,
    );
    const baseFiles = readExact(baseDir, ['manifest.json', 'receipt.json']);
    verify(join(baseDir, 'manifest.json'), builder, record.sourceSha, record.releaseRunId, slsa);
    verify(
      join(baseDir, 'receipt.json'),
      publisher,
      record.publisherSha,
      record.publishRunId,
      slsa,
    );
    const manifest = validateManifest(json(baseFiles['manifest.json']), source);
    const base = validateReceipt(
      json(baseFiles['receipt.json']),
      manifest,
      fingerprint(baseFiles['manifest.json']),
      record.publisherSha,
      record.publishRunId,
    );
    assert.deepEqual(base, checked.base);
    const baseRefs =
      mode === 'sec05'
        ? Object.values(base.images).map((image) => image.ref)
        : [record.runtimeRef, record.migrateRef];
    for (const ref of baseRefs)
      for (const predicate of [slsa, spdx])
        verify('oci://' + ref, publisher, record.publisherSha, record.publishRunId, predicate);
    console.log(
      JSON.stringify(
        {
          status: 'VERIFIED_PUBLICATION_ONLY',
          sourceSha: record.sourceSha,
          candidateRef: record.candidateRef,
          ...(mode === 'sec05'
            ? {
                images: {
                  ...Object.fromEntries(
                    Object.entries(base.images).map(([role, image]) => [role, image.ref]),
                  ),
                  candidate: record.candidateRef,
                },
              }
            : {}),
          sbom: checked.sbom,
          scan: checked.scan,
          deploymentAuthorized: false,
          cutoverAuthorized: false,
        },
        null,
        2,
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error('AUTHZ candidate admission refused');
    process.exitCode = 1;
  });
}
