// Signed code package contract. Verification never extracts or executes a candidate.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  constants,
  openSync,
  fstatSync,
  readSync,
  closeSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalRepository, repositoryId } from './repository-identity.mjs';
import { verifyAttestation } from './artifact-attestation.mjs';
import { localCodeReview } from './staging-home-code-review.mjs';

export const workflow = '.github/workflows/staging-home-code-bundle.yml';
const filename = 'installer-code.tar';
const maxArchive = 32 * 1024 * 1024;
const maxManifest = 16 * 1024;
const sha = /^[a-f0-9]{40}$/;
const runId = /^[1-9][0-9]{0,15}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function fingerprint(bytes) {
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= maxArchive);
  return { filename, bytes: bytes.length, sha256: hash(bytes) };
}

function validateIdentity(identity) {
  exact(identity, ['commit', 'runId', 'runAttempt']);
  assert.match(identity.commit, sha);
  assert.match(identity.runId, runId);
  assert.ok(Number.isSafeInteger(identity.runAttempt) && identity.runAttempt > 0);
}

export function buildCodeManifest(identity, archive) {
  validateIdentity(identity);
  return {
    schemaVersion: 1,
    purpose: 'home-staging-installer-code',
    source: {
      repository: canonicalRepository,
      repositoryId,
      ref: 'refs/heads/main',
      workflow,
      ...identity,
    },
    archive: fingerprint(archive),
  };
}

export function verifyCodeManifest(manifest, identity, archive) {
  assert.deepEqual(manifest, buildCodeManifest(identity, archive));
  return {
    sourceSha: identity.commit,
    archiveSha256: manifest.archive.sha256,
    archiveBytes: manifest.archive.bytes,
    contentVerified: true,
    installationAuthorized: false,
    deploymentAuthorized: false,
  };
}

function readBounded(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd);
    assert.ok(before.isFile() && before.nlink === 1 && before.size > 0 && before.size <= limit);
    const data = Buffer.alloc(before.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const count = readSync(fd, data, offset, data.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    const after = fstatSync(fd);
    assert.equal(offset, before.size);
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeMs, before.mtimeMs);
    return data.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

export function verifySignedCodeBundle(identity, manifestBytes, archive, attest) {
  validateIdentity(identity);
  assert.ok(
    Buffer.isBuffer(manifestBytes) &&
      manifestBytes.length > 0 &&
      manifestBytes.length <= maxManifest,
  );
  // The verifier receives these exact bytes, not a caller-supplied path or an
  // unsigned predicate. No candidate code is imported or evaluated.
  attest(manifestBytes, identity);
  const result = verifyCodeManifest(JSON.parse(manifestBytes.toString('utf8')), identity, archive);
  return {
    ...result,
    signatureVerified: true,
    runId: identity.runId,
    runAttempt: identity.runAttempt,
  };
}

function verifyGitHubManifest(bytes, identity) {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-code-review-'));
  try {
    const path = join(dir, 'manifest.json');
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    const execute = (command, args) => {
      assert.equal(command, 'gh');
      return execFileSync('gh', args, {
        cwd: dir,
        encoding: 'utf8',
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    };
    verifyAttestation(
      execute,
      dir,
      canonicalRepository,
      canonicalRepository,
      path,
      workflow,
      identity.commit,
      identity.runId,
      'https://slsa.dev/provenance/v1',
      { workflows: [workflow], expectedAttempt: identity.runAttempt },
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
}

export function main(args) {
  const [command, commit, run, attempt, directory, current, repository] = args;
  assert.ok(['create', 'verify', 'review', 'review-vps-transition'].includes(command));
  const review = command === 'review' || command === 'review-vps-transition';
  assert.equal(args.length, review ? 7 : 5);
  if (review) {
    assert.match(current, sha);
    assert.notEqual(current, commit);
  }
  assert.match(attempt, /^[1-9][0-9]{0,8}$/);
  const identity = { commit, runId: run, runAttempt: Number(attempt) };
  validateIdentity(identity);
  const archive = readBounded(join(directory, filename), maxArchive);
  const manifestPath = join(directory, 'manifest.json');
  if (command === 'create') {
    writeFileSync(
      manifestPath,
      JSON.stringify(buildCodeManifest(identity, archive), null, 2) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    return { manifestCreated: true, installationAuthorized: false };
  }
  const verified = verifySignedCodeBundle(
    identity,
    readBounded(manifestPath, maxManifest),
    archive,
    verifyGitHubManifest,
  );
  if (review) {
    return {
      ...verified,
      ...localCodeReview(
        repository,
        { current, target: commit, archive },
        command === 'review-vps-transition',
      ),
    };
  }
  return verified;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(JSON.stringify(main(process.argv.slice(2))) + '\n');
  } catch {
    process.stderr.write('Installer code bundle rejected; no installation performed.\n');
    process.exitCode = 1;
  }
}
