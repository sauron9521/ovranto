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
const surfaces = {
  'features/app-settings': ['index'],
  'features/exercises': ['index', 'picker'],
  'features/notifications': ['index', 'count', 'bell', 'runtime', 'settings'],
  'features/progress': ['index', 'exercise', 'chart', 'personal-bests'],
  'features/trainer-athletes': ['index'],
  'screens/exercises': ['index'],
  'screens/home': ['index'],
  'screens/profile': ['index', 'edit', 'settings'],
  'screens/programs': ['index', 'details'],
  'screens/progress': ['index', 'exercise'],
  'screens/sign-in': ['index'],
  'screens/trainer-athletes': ['index'],
  'screens/workouts': ['index', 'create', 'calendar', 'details', 'templates'],
};

for (const platform of ['native', 'web']) {
  test(
    platform + ' resolves remaining feature and screen public APIs',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'ovranto-mobile-remaining-boundaries-'));
      const app = 'apps/mobile';
      const source = app + '/src';
      const caller = source + '/app/example';
      const config = fileURLToPath(
        new URL(
          '../.dependency-cruiser.slices' + (platform === 'web' ? '-web' : '') + '-shadow.mjs',
          import.meta.url,
        ),
      );
      const files = {
        [app + '/tsconfig.json']: JSON.stringify({
          compilerOptions: { paths: { '@/*': ['./src/*'] } },
        }),
      };
      const allowed = [];
      const warnings = [];
      for (const [slice, entrypoints] of Object.entries(surfaces)) {
        const target = source + '/' + slice;
        const alias = '@/' + slice;
        const implementation = target + '/model/private.ts';
        const rule = 'mobile-' + slice.replaceAll('/', '-') + '-public-entrypoint';
        files[implementation] = 'export const value = 1; export type Value = number;';
        files[target + '/internal.ts'] = "export { value } from './model/private';";
        allowed.push([target + '/internal.ts', implementation]);
        for (const entry of entrypoints) {
          const entryFile = target + '/' + entry + '.ts';
          const consumer = caller + '/' + slice.replaceAll('/', '-') + '-' + entry + '.ts';
          files[entryFile] = "export { value } from './model/private';";
          files[consumer] =
            "export { value } from '" + alias + (entry === 'index' ? '' : '/' + entry) + "';";
          allowed.push([consumer, entryFile]);
        }
        for (const [kind, specifier, destination] of [
          ['alias', alias + '/model/private', implementation],
          ['relative', '../../' + slice + '/model/private', implementation],
          ['type', alias + '/model/private', implementation],
          ['root', alias + '/internal', target + '/internal.ts'],
        ]) {
          const consumer = caller + '/' + slice.replaceAll('/', '-') + '-private-' + kind + '.ts';
          files[consumer] =
            (kind === 'type' ? 'export type { Value }' : 'export { value }') +
            " from '" +
            specifier +
            "';";
          warnings.push([consumer, destination, rule, 'warn']);
        }
      }
      try {
        for (const [file, content] of Object.entries(files)) {
          const destination = join(root, file);
          mkdirSync(dirname(destination), { recursive: true });
          writeFileSync(destination, content);
        }
        const result = spawnSync(
          process.execPath,
          [bin, '--config', config, '--output-type', 'json', source],
          { cwd: root, encoding: 'utf8', timeout: 20_000 },
        );
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr || result.stdout);
        const { modules, summary } = JSON.parse(result.stdout);
        const dependencies = new Map(
          modules.map(({ source, dependencies }) => [source, dependencies]),
        );
        for (const [from, to] of allowed) {
          assert.ok(
            dependencies.get(from)?.some((edge) => edge.resolved === to),
            from,
          );
        }
        for (const [from, to] of warnings) {
          assert.ok(
            dependencies
              .get(from)
              ?.some(
                (edge) =>
                  edge.resolved === to &&
                  (!from.endsWith('-type.ts') || edge.dependencyTypes.includes('type-only')),
              ),
            from,
          );
        }
        assert.deepEqual(
          summary.violations
            .map(({ from, to, rule: { name, severity } }) => [from, to, name, severity])
            .sort(),
          warnings.sort(),
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    25_000,
  );
}
