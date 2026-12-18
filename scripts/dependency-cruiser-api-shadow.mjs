import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceAliasPath } from '../apps/api/scripts/source-aliases.mjs';
import { parseModuleImports } from '../apps/api/scripts/import-parser.mjs';
import {
  applicationPackageNames,
  findNamedApplicationImports,
} from './dependency-cruiser-named-imports.mjs';
import {
  discoverWorkspaceRoots,
  findRelativeWorkspaceImports,
} from './dependency-cruiser-relative-imports.mjs';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const generatedPath =
  /^(?:apps\/api\/src\/infra\/database\/generated|packages\/api-client\/src\/generated)(?:\/|$)/;
const relativeRule = 'no-relative-cross-feature-api-imports';
const inwardRule = 'no-inward-to-api-interface-imports';
const endpointTest = 'apps/api/src/common/rate-limit/endpoint-policies.spec.ts';
// Existing metadata-only test coverage, not a blanket test exemption.
const endpointTargets = new Set([
  'admin/trainer-onboarding/controllers/trainer-review.controller',
  'athlete/workout-analytics/controllers/workout-analytics.controller',
  'athlete/workouts/controllers/workouts.controller',
  'public/authentication/controllers/auth.controller',
  'public/exercises/controllers/public-exercises.controller',
  'shared/trainer-athlete-relationships/controllers/trainer-athletes.controller',
  'shared/trainer-onboarding/controllers/trainer-applications.controller',
  'shared/accounts/controllers/users.controller',
  'shared/workout-templates/controllers/template-folders.controller',
  'shared/workout-templates/controllers/workout-templates.controller',
  'trainer/training-programs/controllers/training-program-versions.controller',
  'trainer/training-programs/controllers/training-programs.controller',
]);

function feature(path) {
  return /^apps\/api\/src\/core\/([^/]+)\//.exec(path)?.[1];
}

function edges(graph) {
  if (!Array.isArray(graph?.modules) || !Array.isArray(graph?.summary?.violations)) {
    throw new Error('Invalid dependency-cruiser graph');
  }
  return graph.modules.flatMap(({ source, dependencies }) =>
    dependencies.map((edge) => ({ ...edge, source })),
  );
}

export function summarizeApiGraph(graph) {
  const all = edges(graph);
  const coreAliases = all.filter(
    (edge) => feature(edge.source) && sourceAliasPath(edge.module)?.startsWith('core/'),
  );
  return {
    modules: graph.modules.length,
    records: all.length,
    unresolved: all.filter((edge) => edge.couldNotResolve).length,
    coreAliases: coreAliases.length,
    unresolvedCoreAliases: coreAliases.filter((edge) => edge.couldNotResolve).length,
    rawErrors: graph.summary.error,
  };
}

/** Classify raw rules, then recover relative paths using original specifiers.
 * Do not rely on dependencyTypes: local also matches resolved TS aliases.
 * This is not a replacement for the existing AST or workspace gate.
 */
export function classifyApiShadow(graph) {
  const all = edges(graph);
  const aliasMisclassifications = [];
  const existingTestEdges = [];
  const retained = [];
  for (const violation of graph.summary.violations) {
    const { from, to, unresolvedTo, rule } = violation;
    const edge = all.find(
      (entry) => entry.source === from && entry.resolved === to && entry.module === unresolvedTo,
    );
    const aliasPath = edge ? sourceAliasPath(edge.module) : null;
    if (
      rule.name === relativeRule &&
      edge &&
      !edge.couldNotResolve &&
      /^core\/[^/]+\/(?:[^/]+\/)*[^/]+$/.test(aliasPath ?? '') &&
      edge.module.startsWith('#core/') &&
      !aliasPath.split('/').some((segment) => segment === '.' || segment === '..') &&
      to === 'apps/api/src/' + aliasPath + '.ts'
    ) {
      aliasMisclassifications.push(violation);
    } else if (
      rule.name === inwardRule &&
      edge &&
      !edge.couldNotResolve &&
      from === endpointTest &&
      aliasPath?.startsWith('interfaces/') &&
      endpointTargets.has(aliasPath.slice('interfaces/'.length)) &&
      to === 'apps/api/src/' + aliasPath + '.ts'
    ) {
      existingTestEdges.push(violation);
    } else {
      retained.push(violation);
    }
  }
  const relative = [];
  for (const edge of all) {
    const owner = feature(edge.source);
    if (!owner || !edge.module.startsWith('.')) continue;
    const destination = posix.normalize(posix.join(posix.dirname(edge.source), edge.module));
    const target = feature(destination);
    if (target && owner !== target)
      relative.push({ from: edge.source, specifier: edge.module, destination });
  }
  return { aliasMisclassifications, existingTestEdges, retained, relative };
}

function cruise(root, config) {
  const result = spawnSync(
    process.execPath,
    [
      resolve(repositoryRoot, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
      '--config',
      resolve(repositoryRoot, config),
      '--output-type',
      'json',
      'apps/api/src',
    ],
    { cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024, shell: false },
  );
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1)
    throw new Error('Dependency cruiser failed: ' + result.stderr);
  const graph = JSON.parse(result.stdout);
  if (!Number.isInteger(graph?.summary?.error)) throw new Error('Missing graph error count');
  return graph;
}

// Preserve original specifier identity even when resolution changes the target.
export function compareApiSourcePairs(baseline, candidate) {
  const pairs = (graph) =>
    new Map(
      edges(graph)
        .filter(
          (edge) =>
            edge.source.startsWith('apps/api/src/') &&
            !edge.source.includes('/node_modules/') &&
            !generatedPath.test(edge.source),
        )
        .map(({ source, module }) => [JSON.stringify([source, module]), { source, module }]),
    );
  const before = pairs(baseline);
  const after = pairs(candidate);
  const difference = (a, b) =>
    [...a.keys()]
      .filter((key) => !b.has(key))
      .sort()
      .map((key) => a.get(key));
  const missing = difference(before, after);
  return {
    missing,
    added: difference(after, before),
    missingPrismaAlias: missing.filter((edge) => edge.module === '#prisma/client'),
    missingOther: missing.filter((edge) => edge.module !== '#prisma/client'),
  };
}

// AAR15.5a: an independent source inventory detects omissions shared by both graphs.
// This compares literal specifiers, not runtime evaluation or resolved target identity.
export function compareApiAstCoverage(root, baseline, candidate) {
  const files = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const source = relative(root, path).split(sep).join('/');
      if (generatedPath.test(source)) continue;
      if (entry.isDirectory()) {
        if (!['node_modules', 'dist', 'build', 'coverage', '.next', '.expo'].includes(entry.name))
          walk(path);
      } else if (entry.isFile() && /\.[mc]?ts$/.test(source) && !/\.d\.[mc]?ts$/.test(source)) {
        files.push(source);
      }
    }
  };
  walk(join(root, 'apps/api/src'));
  files.sort();

  const expected = new Map();
  const computed = [];
  for (const source of files) {
    const imports = parseModuleImports(readFileSync(join(root, source), 'utf8'), source, {
      checkComputedRequire: true,
    });
    for (const imported of imports) {
      if (imported.path === null) {
        computed.push({ source, kind: imported.kind, line: imported.line });
        continue;
      }
      const key = JSON.stringify([source, imported.path]);
      if (!expected.has(key)) {
        expected.set(key, { source, module: imported.path });
      }
    }
  }

  const compare = (graph) => {
    const present = new Set(graph.modules.filter((m) => !m.couldNotResolve).map((m) => m.source));
    const all = edges(graph);
    const pairs = new Set(all.map(({ source, module }) => JSON.stringify([source, module])));
    const missingPairs = [...expected.keys()]
      .filter((key) => !pairs.has(key))
      .sort()
      .map((key) => expected.get(key));
    // AAR15.5c: retain exact differences and classify only proven node: representations.
    const nodeProtocolPairs = new Set(
      all
        .filter(
          (edge) =>
            edge.protocol === 'node:' &&
            edge.coreModule === true &&
            edge.couldNotResolve === false &&
            typeof edge.module === 'string' &&
            !edge.module.startsWith('node:') &&
            isBuiltin('node:' + edge.module),
        )
        .map(({ source, module }) => JSON.stringify([source, 'node:' + module])),
    );
    const isProtocolMatch = ({ source, module }) =>
      nodeProtocolPairs.has(JSON.stringify([source, module]));
    return {
      missingSources: files.filter((source) => !present.has(source)),
      missingPairs,
      nodeProtocolMatches: missingPairs.filter(isProtocolMatch),
      unexplainedMissingPairs: missingPairs.filter((pair) => !isProtocolMatch(pair)),
    };
  };

  return {
    sourceFiles: files.length,
    literalPairs: expected.size,
    computed,
    baseline: compare(baseline),
    candidate: compare(candidate),
  };
}

export function inspectGeneratedBoundary(graph) {
  const generated = graph.modules.filter((m) => generatedPath.test(m.source));
  return {
    entrypoints: generated.map(({ source, followable, matchesDoNotFollow, dependencies }) => ({
      source,
      followable,
      matchesDoNotFollow,
      outgoing: dependencies.length,
    })),
    incoming: edges(graph)
      .filter((edge) => !generatedPath.test(edge.source) && generatedPath.test(edge.resolved))
      .map(
        ({ source, module, resolved, couldNotResolve, matchesDoNotFollow, dependencyTypes }) => ({
          source,
          module,
          resolved,
          couldNotResolve,
          matchesDoNotFollow,
          dependencyTypes,
        }),
      ),
  };
}

// CLI audits require the generated Prisma entrypoint to resolve #prisma/client.
export function assertApiShadowPrerequisites(root = repositoryRoot) {
  const client = join(root, 'apps/api/src/infra/database/generated/prisma/client.ts');
  if (!statSync(client, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      'Generated Prisma client is missing. Run pnpm --filter @ovranto/api db:generate before the API resolver shadow audit.',
    );
  }
}

export function inspectApiResolverShadow(root = repositoryRoot) {
  const baseline = cruise(root, '.dependency-cruiser.cjs');
  const candidate = cruise(root, '.dependency-cruiser.api-shadow.cjs');
  const sourceSet = (graph) =>
    new Set(
      graph.modules
        .filter(
          (m) =>
            m.source.startsWith('apps/api/src/') &&
            !m.couldNotResolve &&
            !generatedPath.test(m.source),
        )
        .map((m) => m.source),
    );
  const appNames = applicationPackageNames(root);
  const workspaces = discoverWorkspaceRoots(root);
  const workspacePolicy = (graph) => ({
    named: findNamedApplicationImports(graph, appNames),
    relative: findRelativeWorkspaceImports(graph, workspaces),
  });
  const before = sourceSet(baseline);
  const after = sourceSet(candidate);
  return {
    baseline: summarizeApiGraph(baseline),
    candidate: summarizeApiGraph(candidate),
    sourceOnlyBefore: [...before].filter((path) => !after.has(path)).sort(),
    sourceOnlyAfter: [...after].filter((path) => !before.has(path)).sort(),
    unresolved: edges(candidate)
      .filter((edge) => edge.couldNotResolve)
      .map(({ source, module, resolved }) => ({ source, module, resolved })),
    resolvedWorkspaceRecords: edges(candidate)
      .filter(
        (edge) => !edge.couldNotResolve && /^(?:packages|tooling)\/[^/]+\//.test(edge.resolved),
      )
      .map(({ source, module, resolved, dependencyTypes }) => ({
        source,
        module,
        resolved,
        dependencyTypes,
      })),
    originalSpecifierPairs: compareApiSourcePairs(baseline, candidate),
    astCoverage: compareApiAstCoverage(root, baseline, candidate),
    generatedBoundary: inspectGeneratedBoundary(candidate),
    workspacePolicy: {
      baseline: workspacePolicy(baseline),
      candidate: workspacePolicy(candidate),
    },
    ...classifyApiShadow(candidate),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assertApiShadowPrerequisites();
    const report = inspectApiResolverShadow();
    console.log(JSON.stringify(report, null, 2));
    // Findings are diagnostic. Execution failures still fail closed.
  } catch (error) {
    console.error('[api-resolver-shadow]', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
