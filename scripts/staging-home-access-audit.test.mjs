import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { readPrivateInput } from './staging-home-access-audit.mjs';
test('operator audit only reads bounded private regular files, never symlinks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-access-audit-'));
  try {
    const path = join(dir, 'input');
    writeFileSync(path, 'fixture', { mode: 0o600 });
    assert.equal(readPrivateInput(path, 64), 'fixture');
    assert.throws(() => readPrivateInput(path, 2));
    const link = join(dir, 'link');
    symlinkSync(path, link);
    assert.throws(() => readPrivateInput(link, 64));
    chmodSync(path, 0o644);
    assert.throws(() => readPrivateInput(path, 64));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
