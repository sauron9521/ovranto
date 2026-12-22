import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parseAllDocuments } from 'yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const manifest = (path) => JSON.parse(read(path + '/package.json'));
const apps = ['admin', 'athlete', 'trainer', 'website'];

test('all Next.js apps and lint tooling use the same stable security-patched version', () => {
  const version = manifest('.').devDependencies['eslint-config-next'];
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const [major, minor, patch] = version.split('.').map(Number);
  // December 2026 security release: https://nextjs.org/blog/december-2026-security-release
  assert.ok(major > 16 || (major === 16 && (minor > 5 || (minor === 5 && patch >= 2))));

  const documents = parseAllDocuments(read('pnpm-lock.yaml'));
  assert.ok(documents.every((doc) => doc.errors.length === 0));
  const lock = documents.map((doc) => doc.toJS()).find((doc) => doc.importers?.['apps/admin']);
  assert.ok(lock);
  const lint = lock.importers['.'].devDependencies['eslint-config-next'];
  assert.equal(lint.specifier, version);
  assert.equal(lint.version.split('(')[0], version);

  for (const app of apps) {
    const path = 'apps/' + app;
    assert.equal(manifest(path).dependencies.next, version, path);
    const next = lock.importers[path].dependencies.next;
    assert.equal(next.specifier, version, path);
    assert.equal(next.version.split('(')[0], version, path);
  }
  const runtimes = Object.keys(lock.packages).filter((key) => key.startsWith('next@'));
  assert.deepEqual(runtimes, ['next@' + version]);
});
