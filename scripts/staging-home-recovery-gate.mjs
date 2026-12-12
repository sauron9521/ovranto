// Operator-reviewed recovery evidence gate, not a backup or restore engine.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
  readdirSync,
  lstatSync,
} from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { validateHomeReleaseRequest } from './staging-home-release.mjs';

const project = 'ovranto-staging-home';
const artifacts = ['postgres', 'redis', 'media'];
const day = 86_400_000;
const exact = (object, keys) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort());
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function timestamp(value) {
  const parsed = Date.parse(value);
  assert.ok(Number.isFinite(parsed) && new Date(parsed).toISOString() === value);
  return parsed;
}

// The record must be independently reviewed by the host owner. Its claims
// are not automatically inferred from CI, hashes, or self-reported health.
export function validateRecoveryReview(review, request, files, now = Date.now()) {
  validateHomeReleaseRequest(request);
  exact(review, [
    'schemaVersion',
    'project',
    'release',
    'reviewedAt',
    'drillStartedAt',
    'drillCompletedAt',
    'recoveryPointAt',
    'review',
    'artifacts',
  ]);
  assert.equal(review.schemaVersion, 1);
  assert.equal(review.project, project);
  assert.ok(
    isDeepStrictEqual(review.release, request),
    'Recovery review does not bind the approved release pair',
  );
  assert.equal(review.review, 'OWNER_REVIEWED_INDEPENDENT_RESTORE');
  const reviewed = timestamp(review.reviewedAt);
  const started = timestamp(review.drillStartedAt);
  const completed = timestamp(review.drillCompletedAt);
  const point = timestamp(review.recoveryPointAt);
  assert.ok(point <= started && started <= completed && completed <= reviewed && reviewed <= now);
  assert.ok(now - completed <= 7 * day);
  assert.ok(started - point <= 3_600_000, 'RPO exceeds one hour');
  assert.ok(completed - started <= 14_400_000, 'RTO exceeds four hours');
  exact(review.artifacts, artifacts);
  exact(files, artifacts);
  for (const name of artifacts) {
    const evidence = review.artifacts[name];
    exact(evidence, ['sha256', 'storage', 'result']);
    assert.equal(evidence.storage, 'INDEPENDENT_ENCRYPTED_OFF_HOST');
    assert.equal(evidence.result, 'ISOLATED_RESTORE_REVIEWED_PASS');
    assert.match(evidence.sha256, /^[a-f0-9]{64}$/);
    const bytes = files[name];
    assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 4 * 1024 * 1024);
    assert.equal(hash(bytes), evidence.sha256);
  }
  return {
    project,
    reviewedAt: review.reviewedAt,
    drillCompletedAt: review.drillCompletedAt,
    operatorReviewed: true,
    automatedRestoreProven: false,
    deploymentAuthorized: false,
  };
}

export function readPrivateRecoveryFile(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    assert.ok(
      info.isFile() &&
        info.uid === 0 &&
        info.nlink === 1 &&
        (info.mode & 0o7777) === 0o600 &&
        info.size > 0 &&
        info.size <= limit,
    );
    const bytes = readFileSync(fd);
    assert.equal(bytes.length, info.size);
    return bytes;
  } finally {
    closeSync(fd);
  }
}

// Root-owned review and original, redacted drill reports are a manual
// evidence boundary. The actual off-host restore drill remains mandatory.
export function verifyHomeRecoveryReview(request, { guard, verifyPath, privateDirectory }) {
  try {
    guard();
    assert.equal(privateDirectory, '/etc/ovranto/staging-home');
    const directory = join(privateDirectory, 'recovery-review');
    verifyPath(directory, 'directory');
    assert.equal(lstatSync(directory).mode & 0o7777, 0o700);
    assert.deepEqual(
      readdirSync(directory).sort(),
      ['review.json', ...artifacts.map((name) => name + '.report')].sort(),
    );
    const read = (name, limit) => {
      const path = join(directory, name);
      verifyPath(path, 'file');
      return readPrivateRecoveryFile(path, limit);
    };
    const review = JSON.parse(read('review.json', 32_768).toString('utf8'));
    const files = Object.fromEntries(
      artifacts.map((name) => [name, read(name + '.report', 4 * 1024 * 1024)]),
    );
    return validateRecoveryReview(review, request, files);
  } catch {
    throw new Error('Home recovery review rejected; installation blocked');
  }
}
