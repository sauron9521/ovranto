import assert from 'node:assert/strict';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  assertLegacyVpsDatabaseMode,
  databaseTransitionBarrier,
} from './staging-vps-database-barrier.mjs';

test('only actual absence permits the legacy path to continue to existing gates', () => {
  const root = mkdtempSync(join(tmpdir(), 'ovranto-vps-barrier-'));
  const marker = join(root, 'barrier');
  const inspect = (path) => {
    assert.equal(path, databaseTransitionBarrier);
    return lstatSync(marker);
  };
  try {
    assert.doesNotThrow(() => assertLegacyVpsDatabaseMode(inspect));
    writeFileSync(marker, '{"phase":"completed","expiresAt":"2000-01-01T00:00:00Z"}');
    assert.throws(() => assertLegacyVpsDatabaseMode(inspect), /transition barrier present/);
    writeFileSync(marker, '');
    assert.throws(() => assertLegacyVpsDatabaseMode(inspect), /transition barrier present/);
    rmSync(marker);
    mkdirSync(marker);
    assert.throws(() => assertLegacyVpsDatabaseMode(inspect), /transition barrier present/);
    rmSync(marker, { recursive: true });
    symlinkSync(join(root, 'missing'), marker);
    assert.throws(() => assertLegacyVpsDatabaseMode(inspect), /transition barrier present/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('unexpected filesystem failures are never treated as absence', () => {
  for (const code of ['EACCES', 'EPERM', 'EIO', 'ENOTDIR', 'ELOOP']) {
    assert.throws(
      () =>
        assertLegacyVpsDatabaseMode(() => {
          throw Object.assign(new Error('private path'), { code });
        }),
      /Cannot establish legacy VPS database mode/,
    );
  }
});

const read = (file) => readFileSync(new URL('./' + file, import.meta.url), 'utf8');

test('legacy trusted entrypoints recheck the barrier at their existing guards', () => {
  const boot = read('staging-vps-boot-guardian.mjs');
  assert.match(
    boot,
    /function readVpsBootContext\(\) \{\n  closed\(\);\n  assertLegacyVpsDatabaseMode\(\);/,
  );
  const resume = read('staging-home-resume.mjs');
  assert.match(resume, /checkTrustedVpsBoot\(vps\)/);
  const install = read('staging-home-executor.mjs');
  assert.match(
    install,
    /const observeLocalVps = \(\) => \{\n    assert\.ok\(profile === 'vps' && locked\);\n    verifyTrustedHomePaths\(\);\n    assertLegacyVpsDatabaseMode\(\);/,
  );
  assert.match(install, /verifyVps\(approvedRequest\)/);
  const origin = read('staging-vps-private-edge.mjs');
  assert.match(origin, /const guard = \(\) => \{\n      assertLegacyVpsDatabaseMode\(\);/);
  const worker = read('staging-vps-worker-gate.mjs');
  assert.match(
    worker,
    /const guard = \(\) => \{\n    assertLegacyVpsDatabaseMode\(\);\n    assertOwnership\(\);/,
  );
  const guardian = read('staging-vps-connector-guardian.mjs');
  assert.match(
    guardian,
    /function collectTrustedVpsAdmission\(invocation, phase, connectorId\) \{\n  verifyTrustedHomePaths\(\);\n  assertLegacyVpsDatabaseMode\(\);/,
  );
  assert.match(
    guardian,
    /const guard = \(\) => \{\n    assertLegacyVpsDatabaseMode\(\);\n    assertGuardian\(invocation\);/,
  );
});
