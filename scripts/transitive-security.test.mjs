import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'vitest';
import { parse, parseAllDocuments } from 'yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('security overrides are limited to the reviewed consumers and remove old lockfile resolutions', () => {
  const overrides = parse(read('pnpm-workspace.yaml')).overrides;
  assert.equal(overrides['simple-plist@1.3.1>plist'], '5.2.2');
  assert.equal(overrides['prisma@7.10.1>mysql2'], '3.27.0');
  assert.equal(overrides.plist, undefined);
  assert.equal(overrides.mysql2, undefined);

  const documents = parseAllDocuments(read('pnpm-lock.yaml'));
  assert.ok(documents.every((doc) => doc.errors.length === 0));
  const lock = documents.map((doc) => doc.toJS()).find((doc) => doc.importers?.['apps/mobile']);
  assert.ok(lock);
  assert.equal(lock.overrides['simple-plist@1.3.1>plist'], overrides['simple-plist@1.3.1>plist']);
  assert.equal(lock.overrides['prisma@7.10.1>mysql2'], overrides['prisma@7.10.1>mysql2']);
  assert.deepEqual(
    Object.keys(lock.packages).filter((key) => key.startsWith('plist@')),
    ['plist@5.2.2'],
  );
  assert.deepEqual(
    Object.keys(lock.packages).filter((key) => key.startsWith('mysql2@')),
    ['mysql2@3.27.0'],
  );
  assert.equal(lock.snapshots['simple-plist@1.3.1'].dependencies.plist, '5.2.2');

  const prisma = Object.entries(lock.snapshots).filter(([key]) => key.startsWith('prisma@7.10.1'));
  assert.ok(prisma.length > 0);
  for (const [, snapshot] of prisma) {
    assert.equal(snapshot.dependencies.mysql2.split('(')[0], '3.27.0');
  }
});

test('Expo xcode CommonJS consumer can read and write XML property lists with patched ESM plist', () => {
  let require = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
  // Resolve through the real dependency chain under the isolated linker.
  for (const name of ['expo', '@expo/config', '@expo/config-plugins', 'xcode']) {
    require = createRequire(require.resolve(name));
  }
  const simple = require('simple-plist');
  const sample = {
    CFBundleDisplayName: 'OVRANTO & test',
    UIBackgroundModes: ['audio'],
    Enabled: true,
    Count: 2,
  };
  const xml = simple.stringify(sample);
  assert.match(xml, /<plist version="1.0">/);
  assert.deepEqual(simple.parse(xml), sample);
});

test('Prisma migration CLI resolves the patched MySQL driver without changing Prisma version', () => {
  const require = createRequire(new URL('../tooling/prisma-migrate/package.json', import.meta.url));
  const prisma = createRequire(require.resolve('prisma/package.json'));
  assert.equal(prisma('./package.json').version, '7.10.1');
  assert.equal(prisma('mysql2/package.json').version, '3.27.0');
  const mysql = prisma('mysql2');
  assert.equal(typeof mysql.createConnection, 'function');
  assert.equal(typeof mysql.format, 'function');
  assert.equal(mysql.format('SELECT ?', ['fixture']), "SELECT 'fixture'");
});
