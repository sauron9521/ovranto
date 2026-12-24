import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const bin = fileURLToPath(
  new URL('../../../node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', import.meta.url),
);
const config = fileURLToPath(
  new URL('../.dependency-cruiser.features-shadow.mjs', import.meta.url),
);
const surfaces = {
  'training-programs': ['index', 'athlete', 'create', 'details'],
  'trainer-athletes': ['index'],
  notifications: ['index', 'bell', 'session', 'settings'],
  profile: ['index', 'locale', 'client'],
  'app-settings': ['index', 'server'],
  auth: [
    'index',
    'register',
    'forgot-password',
    'reset-password',
    'verify-email',
    'resend-verification',
    'tokens',
    'session',
  ],
};

test('remaining Athlete slice rules resolve public paths and warn on private imports', () => {
  const root = mkdtempSync(join(tmpdir(), 'ovranto-athlete-features-'));
  const app = 'apps/athlete';
  const caller = app + '/src/widgets/example';
  const files = {
    [app + '/tsconfig.json']: JSON.stringify({
      compilerOptions: { paths: { '@/*': ['./src/*'], '@features/*': ['./src/features/*'] } },
    }),
  };
  const expected = [];
  const allowed = [];
  for (const [slice, entrypoints] of Object.entries(surfaces)) {
    const feature = app + '/src/features/' + slice;
    const privateFile = feature + '/lib/private.ts';
    const rule = 'athlete-' + slice + '-public-entrypoint';
    files[privateFile] = 'export const value = 1; export type Value = number;';
    files[feature + '/internal.ts'] = "export { value } from './lib/private';";
    allowed.push([feature + '/internal.ts', privateFile]);
    for (const name of entrypoints) {
      const target = feature + '/' + name + '.ts';
      const source = caller + '/' + slice + '-' + name + '.ts';
      const specifier = '@features/' + slice + (name === 'index' ? '' : '/' + name);
      files[target] = "export { value } from './lib/private';";
      files[source] = "export { value } from '" + specifier + "';";
      allowed.push([source, target]);
    }
    for (const [kind, specifier, target, typeOnly] of [
      ['alias', '@features/' + slice + '/lib/private', privateFile, false],
      ['relative', '../../features/' + slice + '/lib/private', privateFile, false],
      ['type', '@/features/' + slice + '/lib/private', privateFile, true],
      ['root', '@features/' + slice + '/internal', feature + '/internal.ts', false],
    ]) {
      const source = caller + '/' + slice + '-private-' + kind + '.ts';
      files[source] = typeOnly
        ? "export type { Value } from '" + specifier + "';"
        : "export { value } from '" + specifier + "';";
      expected.push([source, target, rule, 'warn']);
    }
  }
  try {
    for (const [path, content] of Object.entries(files)) {
      const destination = join(root, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, content);
    }
    const result = spawnSync(
      process.execPath,
      [bin, '--config', config, '--output-type', 'json', app + '/src'],
      { cwd: root, encoding: 'utf8', timeout: 20_000 },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const { modules, summary } = JSON.parse(result.stdout);
    const imports = new Map(modules.map(({ source, dependencies }) => [source, dependencies]));
    for (const [source, target] of allowed) {
      assert.ok(
        imports.get(source)?.some((edge) => edge.resolved === target),
        source,
      );
    }
    for (const [source, target] of expected) {
      assert.ok(
        imports
          .get(source)
          ?.some(
            (edge) =>
              edge.resolved === target &&
              (!source.endsWith('-type.ts') || edge.dependencyTypes.includes('type-only')),
          ),
        source,
      );
    }
    assert.deepEqual(
      summary.violations
        .map(({ from, to, rule: { name, severity } }) => [from, to, name, severity])
        .sort(),
      expected.sort(),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 25_000);
