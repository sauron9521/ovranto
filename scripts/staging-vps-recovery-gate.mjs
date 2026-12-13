// VPS05b: read-only, fixed-path post-acceptance recovery evidence gate.
import assert from 'node:assert/strict';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readPrivateRecoveryFile } from './staging-home-recovery-gate.mjs';
import { validateVpsRecoveryEvidence } from './staging-vps-recovery-policy.mjs';

const names = ['postgres', 'redis', 'media', 'privateInputs'];
const files = ['evidence.json', 'review.json', ...names.map((name) => name + '.report')].sort();

// The injected readers are for isolated tests only. The trusted caller uses
// the existing no-follow, root-owned, single-link, mode-0600 bounded reader.
export function readVpsRecoveryEvidence(
  vps,
  identity,
  {
    guard,
    verifyPath,
    privateDirectory,
    inspect = lstatSync,
    list = readdirSync,
    read = readPrivateRecoveryFile,
    clock = Date.now,
  },
) {
  try {
    guard();
    assert.equal(privateDirectory, '/etc/ovranto/staging-home');
    const directory = join(privateDirectory, 'vps-recovery-review');
    const checkDirectory = () => {
      guard();
      verifyPath(directory, 'directory');
      assert.equal(inspect(directory).mode & 0o7777, 0o700);
      assert.deepEqual(list(directory).sort(), files);
    };
    const readFile = (name, limit) => {
      guard();
      const path = join(directory, name);
      verifyPath(path, 'file');
      return read(path, limit);
    };
    checkDirectory();
    const evidence = JSON.parse(readFile('evidence.json', 32_768).toString('utf8'));
    const review = JSON.parse(readFile('review.json', 32_768).toString('utf8'));
    const reports = Object.fromEntries(
      names.map((name) => [name, readFile(name + '.report', 4 * 1024 * 1024)]),
    );
    checkDirectory();
    validateVpsRecoveryEvidence(evidence, vps, identity, review, reports, clock());
    guard();
    return { evidence, review, reports };
  } catch {
    throw new Error('VPS post-acceptance recovery review rejected; operation blocked');
  }
}

export function verifyVpsRecoveryReview(vps, identity, adapters) {
  try {
    const { evidence, review, reports } = readVpsRecoveryEvidence(vps, identity, adapters);
    return validateVpsRecoveryEvidence(
      evidence,
      vps,
      identity,
      review,
      reports,
      (adapters.clock ?? Date.now)(),
    );
  } catch {
    throw new Error('VPS post-acceptance recovery review rejected; operation blocked');
  }
}
