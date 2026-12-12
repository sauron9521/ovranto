import assert from 'node:assert/strict';
import { test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { assertFirstInstallClosed, hostPaths } from './staging-home-executor.mjs';
import { firstInstallTrustedHome } from './staging-home-first-install.mjs';

const expected = [
  '/run/ovranto-staging-home-edge',
  hostPaths.private + '/local-acceptance.json',
  hostPaths.private + '/vm-lab-acceptance.json',
  hostPaths.private + '/vps-acceptance.json',
];
const absent = () => {
  throw Object.assign(new Error('missing'), { code: 'ENOENT' });
};

test('local first-install boundary requires both paths absent and rejects unexpected errors', () => {
  const seen = [];
  assertFirstInstallClosed((path) => {
    seen.push(path);
    return absent();
  });
  assert.deepEqual(seen, expected);
  for (const present of expected) {
    assert.throws(() =>
      assertFirstInstallClosed((path) => {
        if (path === present) return { isSymbolicLink: () => true };
        return absent();
      }),
    );
  }
  assert.throws(() =>
    assertFirstInstallClosed(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    }),
  );
});

test('manual entrypoint refuses candidate checkout and arbitrary CLI arguments', async () => {
  await assert.rejects(firstInstallTrustedHome());
  await assert.rejects(firstInstallTrustedHome(() => {}, 'vps'));
  for (const args of [
    [],
    ['install-local'],
    ['install-local-lab'],
    ['install-local-vps'],
    ['install-local-vps', '/tmp/request.json'],
    ['install-local-lab', '/tmp/request.json'],
    ['install-local', '/tmp/request.json'],
    ['resume-local'],
  ]) {
    const result = spawnSync(
      process.execPath,
      ['scripts/staging-home-first-install.mjs', ...args],
      {
        encoding: 'utf8',
        timeout: 10_000,
      },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /installation rejected or failed/);
  }
});
