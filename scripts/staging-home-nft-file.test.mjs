import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  lstatSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import { homeFilterCandidate } from './staging-home-filter.mjs';

vi.mock('node:child_process', async (original) => ({
  ...(await original()),
  execFileSync: vi.fn(),
}));

let root, paths, guard, verifyPath;
const rules =
  'create table inet ovranto_staging_home\n' +
  homeFilterCandidate({ caddyUid: 996, networkId: 'a'.repeat(64) });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ovranto-nft-test-'));
  paths = { private: root, code: root, dockerConfig: join(root, 'docker-config') };
  mkdirSync(paths.dockerConfig, { mode: 0o700 });
  writeFileSync(join(paths.dockerConfig, 'config.json'), '{}\n', { mode: 0o600 });
  guard = vi.fn();
  verifyPath = vi.fn();
  vi.mocked(execFileSync).mockReset();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function assertNftFile(binary, args, options, check) {
  assert.equal(binary, '/usr/sbin/nft');
  const file = args.at(-1);
  assert.deepEqual(args, [...(check ? ['--check'] : []), '--file', file]);
  assert.equal(dirname(dirname(file)), root);
  assert.match(dirname(file).split('/').at(-1), /^nft-rules-/);
  assert.equal(lstatSync(dirname(file)).mode & 0o7777, 0o700);
  const st = lstatSync(file);
  assert.ok(st.isFile() && st.nlink === 1);
  assert.equal(st.mode & 0o7777, 0o600);
  assert.equal(readFileSync(file, 'utf8'), rules);
  assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
  assert.equal(options.input, undefined);
  assert.ok(verifyPath.mock.calls.some(([p, kind]) => p === file && kind === 'file'));
  assert.ok(guard.mock.calls.length >= 2);
}

for (const check of [true, false]) {
  const operation = check ? 'checkRules' : 'applyRules';
  test(`${operation} uses a private regular file and removes it on success`, () => {
    vi.mocked(execFileSync).mockImplementation((binary, args, options) => {
      assertNftFile(binary, args, options, check);
      return '';
    });
    createTrustedIsolationCommands({ guard, verifyPath, paths })[operation](rules);
    assert.equal(execFileSync.mock.calls.length, 1);
    assert.deepEqual(readdirSync(root), ['docker-config']);
  });
  test(`${operation} fails closed and removes temporary file on nft failure`, () => {
    vi.mocked(execFileSync).mockImplementation((binary, args, options) => {
      assertNftFile(binary, args, options, check);
      throw new Error('nft rejected transaction');
    });
    assert.throws(
      () => createTrustedIsolationCommands({ guard, verifyPath, paths })[operation](rules),
      /Trusted staging isolation command failed/,
    );
    assert.equal(execFileSync.mock.calls.length, 1);
    assert.deepEqual(readdirSync(root), ['docker-config']);
  });
}

test('guard failure immediately before nft execution never runs nft and cleans the file', () => {
  guard
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw new Error('expired observation');
    });
  assert.throws(() =>
    createTrustedIsolationCommands({ guard, verifyPath, paths }).applyRules(rules),
  );
  assert.equal(execFileSync.mock.calls.length, 0);
  assert.deepEqual(readdirSync(root), ['docker-config']);
});
