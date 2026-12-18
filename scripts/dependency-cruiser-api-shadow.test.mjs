import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import {
  assertApiShadowPrerequisites,
  classifyApiShadow,
  compareApiAstCoverage,
  inspectApiResolverShadow,
} from './dependency-cruiser-api-shadow.mjs';

test('API resolver shadow distinguishes aliases, relative imports and exact test edges without suppressing other violations', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-api-shadow-'));
  try {
    const files = {
      'apps/api/package.json': JSON.stringify({ name: '@fixture/api', type: 'module' }),
      'apps/other/package.json': JSON.stringify({ name: '@fixture/other', type: 'module' }),
      'apps/api/src/core/workouts/workspace-violations.ts':
        "import '@fixture/other'; import '../../../../other/src/missing.js';",
      'apps/api/tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'nodenext',
          moduleResolution: 'nodenext',
          paths: {
            '#interfaces/*': ['./src/interfaces/*'],
            '#core/*': ['./src/core/*'],
            '#infra/*': ['./src/infra/*'],
          },
        },
      }),
      'apps/api/src/core/accounts/public-api.ts':
        'export type Identity = string; export const value = 1;',
      'apps/api/src/core/workouts/allowed.ts':
        "import type { Identity } from '#core/accounts/public-api'; export type T = Identity;",
      'apps/api/src/core/workouts/relative.ts':
        "import { value } from '../accounts/public-api.js'; export const x = value;",
      'apps/api/src/core/workouts/missing.ts':
        "import type { Missing } from '../accounts/missing.js'; export type T = Missing;",
      'apps/api/src/core/accounts/private.ts': 'export const secret = 1;',
      'apps/api/src/interfaces/admin/trainer-onboarding/controllers/trainer-review.controller.ts':
        'export const controller = 1;',
      'apps/api/src/interfaces/admin/other.ts':
        "export const other = 1; import '#core/accounts/private'; import '#interfaces/shared/shared'; import '#infra/database/db';",
      'apps/api/src/interfaces/shared/shared.ts': 'export const shared = 1;',
      'apps/api/src/infra/database/db.ts': 'export const db = 1;',
      'apps/api/src/common/rate-limit/endpoint-policies.spec.ts':
        "import '#interfaces/admin/trainer-onboarding/controllers/trainer-review.controller'; import '#interfaces/admin/other';",
      'apps/api/src/common/other.spec.ts':
        "import '#interfaces/admin/trainer-onboarding/controllers/trainer-review.controller';",
      'apps/api/src/core/accounts/runtime.ts':
        "import '#interfaces/admin/trainer-onboarding/controllers/trainer-review.controller';",
    };
    for (const [path, source] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    const report = inspectApiResolverShadow(root);
    assert.equal(report.candidate.unresolvedCoreAliases, 0);
    assert.deepEqual(report.workspacePolicy.candidate, report.workspacePolicy.baseline);
    assert.ok(report.workspacePolicy.candidate.named.some((v) => v.includes('@fixture/other')));
    assert.ok(
      report.workspacePolicy.candidate.relative.some((v) => v.includes('other/src/missing.js')),
    );
    assert.ok(report.aliasMisclassifications.some((v) => v.from.endsWith('/allowed.ts')));
    assert.equal(report.existingTestEdges.length, 1);
    assert.ok(report.relative.some((v) => v.from.endsWith('/relative.ts')));
    assert.ok(report.relative.some((v) => v.from.endsWith('/missing.ts')));
    assert.ok(report.retained.some((v) => v.from.endsWith('/relative.ts')));
    assert.ok(report.retained.some((v) => v.from.endsWith('/endpoint-policies.spec.ts')));
    assert.ok(report.retained.some((v) => v.from.endsWith('/other.spec.ts')));
    assert.ok(report.retained.some((v) => v.from.endsWith('/runtime.ts')));
    for (const name of [
      'no-cross-audience-api-imports',
      'no-api-interface-private-feature-imports',
      'no-api-interface-database-imports',
    ]) {
      assert.ok(
        report.retained.some((v) => v.rule.name === name),
        name,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('SA03c resolves installed public ESM exports without opening private subpaths or masking relative workspace paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-api-workspace-shadow-'));
  try {
    const files = {
      'apps/api/tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'nodenext',
          moduleResolution: 'nodenext',
          paths: { '#interfaces/*': ['./src/interfaces/*'] },
        },
      }),
      'apps/api/package.json': JSON.stringify({
        name: '@fixture/api',
        type: 'module',
        dependencies: { '@fixture/shared': 'workspace:*' },
      }),
      'packages/shared/package.json': JSON.stringify({
        name: '@fixture/shared',
        type: 'module',
        exports: {
          '.': { types: './src/index.d.ts', import: './src/index.js', default: './src/index.js' },
        },
      }),
      'packages/shared/src/index.js': 'export const value = 1;',
      'packages/shared/src/index.d.ts': 'export declare const value: number;',
      'packages/shared/src/private.js': 'export const secret = 1;',
      'apps/api/src/allowed.ts': "import { value } from '@fixture/shared'; export const x = value;",
      'apps/api/src/private.ts':
        "import { secret } from '@fixture/shared/src/private.js'; export const x = secret;",
      'apps/api/src/relative.ts':
        "import { secret } from '../../../packages/shared/src/private.js'; export const x = secret;",
      'packages/shared/src/unused.js': 'export const unused = 1;',
    };
    for (const [path, source] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    const link = join(root, 'apps/api/node_modules/@fixture/shared');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(root, 'packages/shared'), link, 'junction');
    const report = inspectApiResolverShadow(root);
    assert.ok(
      report.resolvedWorkspaceRecords.some(
        (edge) =>
          edge.source.endsWith('/allowed.ts') &&
          edge.module === '@fixture/shared' &&
          edge.resolved === 'packages/shared/src/index.js',
      ),
    );
    assert.ok(
      report.unresolved.some(
        (edge) =>
          edge.source.endsWith('/private.ts') && edge.module === '@fixture/shared/src/private.js',
      ),
    );
    assert.ok(
      report.retained.some(
        (v) =>
          v.from.endsWith('/relative.ts') &&
          v.rule.name === 'no-relative-cross-workspace-source-imports',
      ),
    );
    assert.ok(!report.retained.some((v) => v.from.endsWith('/allowed.ts')));
    assert.deepEqual(report.sourceOnlyBefore, []);
    assert.deepEqual(report.sourceOnlyAfter, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('SA03f retains generated entrypoints and forbidden installed dist/build edges without traversing their implementation', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-api-shadow-exclusions-'));
  try {
    const files = {
      'apps/api/package.json': JSON.stringify({ name: '@fixture/api', type: 'module' }),
      'apps/api/src/interfaces/admin/forbidden.ts':
        "import type { Prisma } from '#prisma/client'; export type Forbidden = Prisma;",

      'apps/api/tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'nodenext',
          moduleResolution: 'nodenext',
          paths: {
            '#prisma/*': ['./src/infra/database/generated/prisma/*'],
          },
        },
      }),
      'apps/api/src/core/accounts/probe.ts': [
        "import { value } from 'date-fns';",
        "import { value as other } from 'luxon';",
        "import { harmless } from 'fixture-built';",
        "import type { Prisma } from '#prisma/client';",
        'export const result = value + other + harmless;',
        'export type Model = Prisma;',
      ].join('\n'),
      'apps/api/src/infra/database/generated/prisma/client.ts':
        "import 'generated-private-dependency'; export type Prisma = string;",
      'node_modules/date-fns/package.json': JSON.stringify({
        name: 'date-fns',
        type: 'module',
        exports: { '.': './dist/index.js' },
      }),
      'node_modules/date-fns/dist/index.js': 'export const value = 1;',
      'node_modules/luxon/package.json': JSON.stringify({
        name: 'luxon',
        type: 'module',
        exports: { '.': './build/index.js' },
      }),
      'node_modules/luxon/build/index.js': 'export const value = 2;',
      'node_modules/fixture-built/package.json': JSON.stringify({
        name: 'fixture-built',
        type: 'module',
        exports: { '.': './dist/index.js' },
      }),
      'node_modules/fixture-built/dist/index.js':
        "import 'external-private-dependency'; export const harmless = 3;",
    };
    for (const [path, source] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    const report = inspectApiResolverShadow(root);
    for (const [module, target] of [
      ['date-fns', 'node_modules/date-fns/dist/index.js'],
      ['luxon', 'node_modules/luxon/build/index.js'],
    ]) {
      assert.ok(
        report.retained.some(
          (v) =>
            v.rule.name === 'datetime-library-owner' &&
            v.unresolvedTo === module &&
            v.to === target,
        ),
        module,
      );
    }
    assert.equal(report.baseline.rawErrors, 2);
    assert.equal(report.candidate.rawErrors, 3);
    assert.ok(
      report.retained.some(
        (v) =>
          v.from.endsWith('/forbidden.ts') &&
          v.rule.name === 'no-api-interface-database-imports' &&
          v.unresolvedTo === '#prisma/client',
      ),
    );
    assert.deepEqual(report.originalSpecifierPairs.missingOther, []);
    assert.deepEqual(report.originalSpecifierPairs.missingPrismaAlias, []);
    assert.deepEqual(report.generatedBoundary.entrypoints, [
      {
        source: 'apps/api/src/infra/database/generated/prisma/client.ts',
        followable: false,
        matchesDoNotFollow: true,
        outgoing: 0,
      },
    ]);
    assert.equal(report.generatedBoundary.incoming.length, 2);
    assert.ok(
      report.generatedBoundary.incoming.every(
        (v) =>
          v.module === '#prisma/client' &&
          v.matchesDoNotFollow &&
          !v.couldNotResolve &&
          v.dependencyTypes.includes('type-only'),
      ),
    );
    assert.deepEqual(report.sourceOnlyBefore, []);
    assert.deepEqual(report.sourceOnlyAfter, []);
    assert.deepEqual(report.unresolved, []);
    assert.ok(!report.retained.some((v) => v.unresolvedTo === 'fixture-built'));
    // The harmless edge stays visible via pair parity; neither external nor
    // generated implementation dependencies are followed.
    assert.equal(report.originalSpecifierPairs.missing.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('AAR15.5a independently inventories literal AST pairs even when both graphs omit them', () => {
  const root = mkdtempSync(join(tmpdir(), 'ovranto-ast-shadow-'));
  try {
    const source = 'apps/api/src/core/workouts/reader.ts';
    const isolated = 'apps/api/src/core/workouts/isolated.ts';
    const generated = 'apps/api/src/infra/database/generated/prisma/client.ts';
    const files = {
      [source]: [
        "import type { T } from '#core/accounts/public-api';",
        "export type U = import('#core/accounts/public-api').T;",
        "export { value } from './local.js';",
        "const loader = () => import('./dynamic.js');",
        'const computed = () => require(name);',
        "// import './fake.js';",
      ].join('\n'),
      [isolated]: 'export const value = 1;',
      [generated]: "import 'ignored-generated';",
      'apps/api/src/global.d.ts': "import type { T } from 'ignored-declaration';",
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    const graph = (dependencies) => ({
      modules: [{ source, dependencies }],
      summary: { violations: [] },
    });
    const baseline = graph([{ module: './local.js' }]);
    const candidate = graph([
      { module: './local.js' },
      { module: '#core/accounts/public-api', couldNotResolve: true },
    ]);
    const report = compareApiAstCoverage(root, baseline, candidate);
    assert.equal(report.sourceFiles, 2);
    assert.equal(report.literalPairs, 3);
    assert.deepEqual(report.computed, [{ source, kind: 'require-unresolved', line: 5 }]);
    assert.deepEqual(report.baseline.missingSources, [isolated]);
    assert.deepEqual(report.candidate.missingSources, [isolated]);
    assert.deepEqual(report.baseline.missingPairs, [
      { source, module: '#core/accounts/public-api' },
      { source, module: './dynamic.js' },
    ]);
    assert.deepEqual(report.candidate.missingPairs, [{ source, module: './dynamic.js' }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('AAR15.5c classifies only resolved same-source Node protocol representations', () => {
  const root = mkdtempSync(join(tmpdir(), 'ovranto-node-protocol-shadow-'));
  try {
    const source = 'apps/api/src/core/workouts/reader.ts';
    const other = 'apps/api/src/core/workouts/other.ts';
    mkdirSync(dirname(join(root, source)), { recursive: true });
    writeFileSync(
      join(root, source),
      [
        "import 'node:crypto';",
        "import 'node:test';",
        "import 'node:fs/promises';",
        "import 'node:path';",
        "import 'node:os';",
        "import 'node:util';",
        "import 'node:not-a-real-builtin';",
        "import 'node:events';",
        "import 'node:net';",
        "import 'crypto';",
      ].join('\n'),
    );
    writeFileSync(join(root, other), "import 'node:util';");
    const builtin = (module) => ({
      module,
      protocol: 'node:',
      coreModule: true,
      couldNotResolve: false,
    });
    const graph = {
      modules: [
        {
          source,
          dependencies: [
            builtin('crypto'),
            builtin('test'),
            builtin('fs/promises'),
            { ...builtin('path'), protocol: undefined },
            { ...builtin('os'), coreModule: false },
            builtin('not-a-real-builtin'),
            { ...builtin('events'), couldNotResolve: true },
            { ...builtin('net'), couldNotResolve: undefined },
          ],
        },
        { source: other, dependencies: [builtin('util')] },
      ],
      summary: { violations: [] },
    };
    const report = compareApiAstCoverage(root, graph, graph);
    const pairs = (modules) => modules.map((module) => ({ source, module }));
    assert.deepEqual(report.baseline, report.candidate);
    assert.deepEqual(report.candidate.nodeProtocolMatches, [
      { source: other, module: 'node:util' },
      ...pairs(['node:crypto', 'node:fs/promises', 'node:test']),
    ]);
    assert.deepEqual(
      report.candidate.unexplainedMissingPairs,
      pairs([
        'node:events',
        'node:net',
        'node:not-a-real-builtin',
        'node:os',
        'node:path',
        'node:util',
      ]),
    );
    assert.equal(report.candidate.missingPairs.length, 10);
    assert.deepEqual(report.candidate.missingSources, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLA11 classifies only exact resolved Core aliases and metadata-test edges', () => {
  const source = 'apps/api/src/core/workouts/reader.ts';
  const endpoint = 'apps/api/src/common/rate-limit/endpoint-policies.spec.ts';
  const target = '#core/accounts/public-api';
  const template = '#interfaces/shared/workout-templates/controllers/workout-templates.controller';
  const folders = '#interfaces/shared/workout-templates/controllers/template-folders.controller';
  const relativeRule = 'no-relative-cross-feature-api-imports';
  const inwardRule = 'no-inward-to-api-interface-imports';
  const cases = [
    [source, target, 'apps/api/src/core/accounts/public-api.ts', false, relativeRule],
    [source, target, 'apps/api/src/core/accounts/private.ts', false, relativeRule],
    [source, target, 'apps/api/src/core/accounts/public-api.ts', true, relativeRule],
    [
      source,
      '../accounts/public-api.js',
      'apps/api/src/core/accounts/public-api.ts',
      false,
      relativeRule,
    ],
    [
      source,
      '#core/accounts/../accounts/public-api',
      'apps/api/src/core/accounts/../accounts/public-api.ts',
      false,
      relativeRule,
    ],
    [
      endpoint,
      template,
      'apps/api/src/interfaces/shared/workout-templates/controllers/workout-templates.controller.ts',
      false,
      inwardRule,
    ],
    [
      endpoint,
      folders,
      'apps/api/src/interfaces/shared/workout-templates/controllers/template-folders.controller.ts',
      false,
      inwardRule,
    ],
    [
      source,
      template,
      'apps/api/src/interfaces/shared/workout-templates/controllers/workout-templates.controller.ts',
      false,
      inwardRule,
    ],
    [
      endpoint,
      template,
      'apps/api/src/interfaces/shared/workout-templates/controllers/template-folders.controller.ts',
      false,
      inwardRule,
    ],
    [
      endpoint,
      '#interfaces/shared/workout-templates/controllers/other.controller',
      'apps/api/src/interfaces/shared/workout-templates/controllers/other.controller.ts',
      false,
      inwardRule,
    ],
  ];
  const modules = cases.map(([from, module, resolved, couldNotResolve]) => ({
    source: from,
    dependencies: [{ module, resolved, couldNotResolve }],
  }));
  const violations = cases.map(([from, unresolvedTo, to, , name]) => ({
    from,
    unresolvedTo,
    to,
    rule: { name },
  }));
  // Distinguish the unresolved duplicate from the resolved record by its
  // original source, as real dependency graphs contain one record per pair.
  modules[2].source = source.replace('reader.ts', 'unresolved.ts');
  violations[2].from = modules[2].source;
  const result = classifyApiShadow({ modules, summary: { violations } });
  assert.deepEqual(result.aliasMisclassifications, [violations[0]]);
  assert.deepEqual(result.existingTestEdges, [violations[5], violations[6]]);
  assert.deepEqual(
    result.retained,
    [1, 2, 3, 4, 7, 8, 9].map((index) => violations[index]),
  );
  assert.equal(result.relative.length, 1);
});

test('API resolver shadow CLI prerequisites require the generated Prisma client file', () => {
  const root = mkdtempSync(join(tmpdir(), 'ovranto-shadow-prerequisite-'));
  try {
    assert.throws(
      () => assertApiShadowPrerequisites(root),
      /pnpm --filter @ovranto\/api db:generate/,
    );
    const client = join(root, 'apps/api/src/infra/database/generated/prisma/client.ts');
    mkdirSync(dirname(client), { recursive: true });
    writeFileSync(client, 'export {};');
    assert.doesNotThrow(() => assertApiShadowPrerequisites(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
