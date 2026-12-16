import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parse, parseAllDocuments } from 'yaml';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));

test('migration dependency graph contains only the reviewed CLI, with aligned Prisma and scoped Effect override', () => {
  const api = json('apps/api/package.json');
  const migration = json('tooling/prisma-migrate/package.json');
  const documents = parseAllDocuments(read('pnpm-lock.yaml'));
  assert.ok(documents.every((doc) => doc.errors.length === 0));
  const lock = documents.map((doc) => doc.toJS()).find((doc) => doc.importers?.['apps/api']);
  assert.ok(lock);
  const workspace = parse(read('pnpm-workspace.yaml'));
  assert.equal(migration.private, true);
  assert.deepEqual(migration.dependencies, { prisma: '7.10.1' });
  assert.equal(migration.devDependencies, undefined);
  assert.equal(migration.scripts, undefined);
  assert.equal(api.devDependencies.prisma, '^' + migration.dependencies.prisma);
  assert.equal(api.dependencies['@prisma/client'], '^' + migration.dependencies.prisma);
  assert.equal(api.dependencies['@prisma/adapter-pg'], '^' + migration.dependencies.prisma);
  assert.equal(
    lock.importers['tooling/prisma-migrate'].dependencies.prisma.version,
    lock.importers['apps/api'].devDependencies.prisma.version,
  );
  assert.deepEqual(migration.allowScripts, {
    '@prisma/engines@7.10.1': true,
    'prisma@7.10.1': true,
  });
  assert.equal(workspace.overrides['@prisma/config@7.10.1>effect'], '3.22.1');
  assert.equal(lock.overrides['@prisma/config@7.10.1>effect'], '3.22.1');
  const config = Object.entries(lock.snapshots).filter(([key]) =>
    key.startsWith('@prisma/config@7.10.1'),
  );
  assert.ok(config.length > 0);
  for (const [, snapshot] of config) assert.equal(snapshot.dependencies.effect, '3.22.1');
});

test('migration image never compiles or copies application source, and uses canonical schemas and migrations', () => {
  const docker = read('apps/api/Dockerfile');
  const deps = docker.split('FROM base AS migration-deps\n')[1].split('\nFROM ')[0];
  const final = docker.split('AS migrate\n')[1].split('\nFROM ')[0];
  assert.match(deps, /@ovranto\/prisma-migrate\.\.\. install --prod --frozen-lockfile/);
  assert.match(deps, /@ovranto\/prisma-migrate --prod deploy \/app\/migrate/);
  assert.doesNotMatch(deps, /COPY \. \.|@ovranto\/api |db:generate|nest build/);
  const copies = final.match(/^COPY .*$/gm);
  assert.deepEqual(copies, [
    'COPY --from=migration-deps /app/migrate/node_modules/ ./node_modules/',
    'COPY --from=migration-deps /app/migrate/package.json ./package.json',
    'COPY tooling/prisma-migrate/prisma7.config.ts ./prisma7.config.ts',
    'COPY apps/api/prisma/schemas/ ./prisma/schemas/',
    'COPY apps/api/prisma/migrations/ ./prisma/migrations/',
  ]);
  assert.match(final, /^USER node$/m);
  assert.match(
    final,
    /CMD \["\.\/node_modules\/\.bin\/prisma", "migrate", "deploy", "--config", "prisma7.config.ts"\]/,
  );
  const config = read('tooling/prisma-migrate/prisma7.config.ts');
  assert.match(config, /schema: 'prisma\/schemas\/'/);
  assert.match(config, /migrations: \{ path: 'prisma\/migrations' \}/);
  assert.match(config, /url: process\.env\['DATABASE_URL'\]/);
  assert.doesNotMatch(config, /^import 'dotenv|seed:/m);
  assert.match(
    read('apps/api/Dockerfile.dockerignore'),
    /^!tooling\/prisma-migrate\/prisma7\.config\.ts$/m,
  );
});

test('CI checks the actual migration container contains no API or development tooling', () => {
  const ci = read('.github/workflows/ci.yml');
  const check = ci
    .split('docker run --rm --entrypoint sh ovranto-api:migrate-ci -ec')[1]
    .split('echo "Docker image size')[0];
  for (const item of [
    'src',
    'dist',
    'prisma/seed.ts',
    'node_modules/@nestjs/cli',
    'node_modules/@nestjs/core',
    'node_modules/vitest',
    'node_modules/oxlint',
    'node_modules/typescript',
  ]) {
    assert.ok(check.includes('test ! -e ' + item));
  }
  assert.ok(check.includes('node_modules/.bin/prisma --version'));
  assert.ok(check.includes('3.22.1'));
  assert.ok(check.includes(String.raw`prisma.resolve(\"@prisma/config\")`));
  assert.ok(check.includes(String.raw`config(\"effect/package.json\")`));
});
