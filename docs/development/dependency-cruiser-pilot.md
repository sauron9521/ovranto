# Workspace import boundaries: dependency-cruiser

Workspace source imports are enforced by dependency-cruiser's parsed JSON graph
in the **required** CI `Tooling contracts / Vitest Node 24` job. The former
regex-based source scanner has been removed from
`scripts/check-workspace-boundaries.mjs`; that script remains responsible for
manifest-based invariants and dependency-cycle checks.

## Required checks

- `pnpm test:tooling`: validates the workspace manifest checker, graph
  regression fixtures, CI configuration and other repository contracts.
- `pnpm architecture:cruise:boundaries`: loads a dependency-cruiser graph
  **once**, then rejects exact named application package imports and relative
  cross-workspace imports, including paths whose destination does not resolve.
- `node scripts/check-workspace-boundaries.mjs`: combines manifest checks and
  the parsed source graph for direct CLI use. Its exported
  `checkWorkspaceBoundaries(root)` checks **manifests only**, without source
  parsing. Do not confuse the exported function with the full CLI check.

The existing API architecture and NestJS provider/DI checks remain separate
required gates. No new dependency or CI job name is needed for this cutover.

## Standalone diagnostic commands

- `pnpm architecture:cruise:named`: inspect exact named application imports.
- `pnpm architecture:cruise:relative`: inspect relative workspace imports.
- `pnpm architecture:cruise`: dependency-cruiser's declarative rules for
  resolved cross-app, package and API feature dependencies.
- The on-demand Tooling audit workflow runs only the combined
  `architecture:cruise:boundaries` command for both named and relative
  imports and the resolved declarative-rule errors. When any resolved rule is
  violated, the command formats the **same JSON graph** with dependency-cruiser's
  native `depcruise-fmt -T err-long` reporter. It does not perform another
  source scan. Knip and the Turborepo dry run remain unchanged.
  `architecture:cruise`, `architecture:cruise:named` and
  `architecture:cruise:relative` are still available for local diagnosis.

The combined gate is authoritative for workspace source imports. Standalone
diagnostics are not a substitute for that required gate.

## Covered source and syntax

The graph includes workspace `src/` files under `apps/`, `packages/` and
`tooling/`, including `*.spec.ts`, `*.test.ts` and nested `test`,
`tests` and `e2e` directories. `node_modules`, `.next`, `.expo`, build
outputs, coverage and generated directories are excluded.

The required graph scanner reads literal import specifiers rather than
resolved destination paths alone. Regression fixtures cover unresolved
cross-workspace relative imports from:

- Static and side-effect imports, named/star re-exports
- Literal dynamic `import()` and CommonJS `require()`
- TypeScript `import type`, `export type` and TSX type-only imports
- Test files and test source directories
- Application package imports from those syntax forms

The old regex scanner reported false positives on import-like text inside
comments and strings. The graph scanner parses real dependencies instead.

## Checks retained in the manifest guard

`checkWorkspaceBoundaries(root)` still detects missing or duplicate workspace
package names, direct manifest dependencies on application workspaces across
dependency categories, and cycles between shared `packages/` and `tooling/`
workspaces. The manifest tests still run in required CI.

Other architecture checks, including NestJS DI/provider registration and
computed dynamic-import policy checks, remain independent. Nonliteral or
runtime-computed paths are not asserted as complete static graph coverage:
maintain their dedicated guards and review them before broadening this policy.

## Why the source scanner was retired

PRs #691–#697 introduced parsed import analysis, added coverage for unresolved
targets and test source files, promoted the combined graph to required CI, and
verified common syntax forms. This cutover removes only the now-duplicated
legacy relative-import regex and file walker. Manifest and dependency-cycle
checks stay in place.

Tests now prove that the **required graph** rejects invalid literal imports
instead of expecting a second regex implementation to reject them. Do not
reintroduce a duplicate source-text parser when a graph regression or rule
needs adjustment.

## SA03b — API resolver shadow (#920)

On reviewed main `1fea2364d7d0ba45ac09b74035f08ff5e02e80f9`, run the
opt-in diagnostic from the repository root after the frozen install and
Prisma generation:

```sh
node scripts/dependency-cruiser-api-shadow.mjs
```

The shadow compares two graph runs over the same `apps/api/src` entry root.
The candidate extends the existing configuration only with the API tsconfig;
the required workspace configuration and gate remain unchanged. Findings are
reported as JSON without turning diagnostics into a blocking gate. Execution
errors still fail the command.

| Metric                         | Baseline | Candidate |
| ------------------------------ | -------: | --------: |
| Resolved API source modules    |      588 |       588 |
| All graph modules              |      690 |       607 |
| Dependency records             |     2285 |      2159 |
| Unresolved dependency records  |      620 |        14 |
| Core-origin Core-alias records |       71 |        71 |
| Unresolved Core-alias records  |       71 |         0 |
| Raw rule errors                |        0 |        77 |

The resolved API source module sets match. Whole graph counts differ due to
resolution and graph deduplication; they are not source coverage percentages.
The remaining 14 unresolved records reference the existing @gym/domain and
@gym/datetime workspace package names. Do not claim full resolver coverage.

The diagnostic retains every raw violation except two explicitly classified
categories: 67 alias records incorrectly matched by the relative-feature
rule and 10 existing endpoint metadata test edges in
`apps/api/src/common/rate-limit/endpoint-policies.spec.ts`. The latter require
the exact source, original alias and resolved controller target; they are not
a general test exemption. Original-specifier checking separately detects
cross-feature relative imports, including unresolved targets. On this
baseline there are zero retained violations and zero such relative findings.
Alias classification does not authorize private feature imports: the
existing API AST gate still owns that policy and provider checks.

The real Dependency Cruiser fixture proves that resolved aliases, relative
imports (including missing targets), new test edges, runtime inward imports,
private feature imports, cross-audience imports and database imports remain
distinguishable. The existing required workspace gate and fixtures stay
authoritative. Do not substitute this API-only diagnostic for the monorepo
gate. Promotion requires a separate owner review, workspace resolution parity,
negative-fixture evidence and reconciliation with the naming migration NM05.
No resolver promotion, runtime changes, new dependency or release approval
in SA03b.

## SA03c — workspace exports in API resolver shadow (#920)

On reviewed main `f58c99f02585fa4595d0481075286aa22e1b8438`, the
remaining 14 unresolved records in SA03b came from the two installed
workspace packages using manifest exports. The shadow config now enables
Dependency Cruiser's enhanced resolver exportsFields and native ESM
conditions (import, node, default). No hard-coded workspace alias map,
package manifest edits or runtime resolution changes are needed.

| Metric                          | SA03b candidate | SA03c candidate |
| ------------------------------- | --------------: | --------------: |
| Resolved API source modules     |             588 |             588 |
| All graph modules               |             607 |             620 |
| Dependency records              |            2159 |            2173 |
| Unresolved records              |              14 |               0 |
| Unresolved Core-alias records   |               0 |               0 |
| Raw rule errors                 |              77 |              77 |
| Retained shadow violations      |               0 |               0 |
| Cross-feature relative findings |               0 |               0 |

The required baseline graph remains unchanged (620 unresolved records in
the API-root comparison). The shadow source sets are equal. The new
report exposes the actual unresolved records and resolved workspace
records, rather than counts alone: 14 API-to-workspace records plus one
Domain-to-Datetime record, resolving through the public index.js exports.
The added fixture uses a real workspace package link with conditional
exports. It proves that a public import resolves to its runtime entry,
an unexported private subpath remains unresolved, and a cross-workspace
relative import is still classified as a forbidden edge. The earlier
negative fixture remains in place.

This is observed zero unresolved records for this pinned API-root graph,
not full monorepo coverage or semantic validation of every import.
The ESM conditions represent runtime entries rather than declaration
resolution, and the graph still excludes generated directories and stops
at node_modules. Unresolved records are advisory, not a new blocking
rule. Keep the existing TypeScript and architecture guards authoritative.
Promotion requires separate review of workspace-wide resolver and
original-specifier rule parity, including other app/runtime profiles and
naming migration. Do not enable the API-specific config in required CI.

## SA03d — resolver promotion readiness (#920)

Reviewed main `d3a4dd1eb2c981dbc7cf26016c09380b4dd0d9d0`; #1100's CI and
Web / Integration E2E passed at its exact PR head. Dependency Cruiser
18.9.0, frozen offline install and generated Prisma client. This is a
read-only experiment using temporary configurations, not a resolver rollout.

### Per-root runtime profile comparison

For each entry root below, compare the existing configuration with a candidate
using that app's own tsconfig (where present) and the package exports resolver.
Use the entire named directory, including configuration and test files
covered by Dependency Cruiser, not just src. Count resolved modules owned by
the entry root (exclude node_modules), their dependency records, unresolved
records, and the set of original (source, module specifier) pairs. Compare
source sets, not all graph nodes: resolution changes external and transitive
nodes. The combined workspace gate remains the authoritative full-root check.

Profiles: API and the four Next server candidates use import/node/default;
the Next browser candidates and Expo web use import/browser/default plus
aliasFields browser. Expo native uses import/require/react-native/default.
The six package roots and tooling use import/node/default. API, Next, Expo,
api-client and ui-web use their existing tsconfig; the other roots do not.
These are static diagnostic approximations, not replicas of Next's RSC,
Metro's platform selection, or TypeScript declaration resolution.

| Entry root / profile          | Owned modules | Baseline records | Baseline unresolved | Exports candidate records | Missing original pairs | Scoped-exclude candidate records | Missing original pairs |
| ----------------------------- | ------------: | ---------------: | ------------------: | ------------------------: | ---------------------: | -------------------------------: | ---------------------: |
| apps/api                      |           703 |             3334 |                 630 |                      3192 |                    141 |                             3734 |                    131 |
| apps/admin (server/browser)   |            50 |              128 |                  47 |                       119 |                      9 |                              160 |                      0 |
| apps/athlete (server/browser) |           296 |              971 |                 305 |                       952 |                     19 |                             1233 |                      0 |
| apps/landing (server/browser) |           101 |              220 |                  92 |                       213 |                      7 |                              266 |                      0 |
| apps/trainer (server/browser) |            56 |              156 |                  61 |                       145 |                     11 |                              191 |                      0 |
| apps/mobile (native)          |           258 |              901 |                 445 |                       900 |                      3 |                             1153 |                      0 |
| apps/mobile (web)             |           258 |              901 |                 445 |                       898 |                      3 |                             1153 |                      0 |
| packages/api-client           |             7 |               10 |                   0 |                         9 |                      1 |                               14 |                      0 |
| packages/datetime             |             6 |               27 |                   4 |                        27 |                      0 |                               27 |                      0 |
| packages/design-tokens        |             8 |               13 |                   0 |                        12 |                      1 |                               17 |                      0 |
| packages/domain               |             6 |               13 |                   4 |                        13 |                      0 |                               13 |                      0 |
| packages/i18n                 |            12 |               23 |                   0 |                        23 |                      0 |                               23 |                      0 |
| packages/ui-web               |             7 |               17 |                   0 |                        17 |                      0 |                               21 |                      0 |
| tooling                       |             5 |                7 |                   3 |                         5 |                      2 |                                7 |                      0 |

All 18 profile comparisons retained their owned resolved module sets; both
candidate variants reported zero unresolved records. The four paired Next
profiles had equal table counts, not a proof that their targets or runtime
conditions are interchangeable. The API profile retained 77 raw errors
(67 relative-rule alias misclassifications and 10 exact endpoint metadata
test edges); the other profiles had zero raw errors. These wider API-root
counts supersede neither the narrower historical SA03b/c source-root
measurements nor required CI results.

### Blocking evidence: export resolution can hide forbidden edges

The existing broad exclusion of any dist/build/generated directory matches
resolved dependency package targets, not just project build artifacts.
The original-specifier comparison exposed missing pairs such as:

- apps/api/prisma/seed.ts — dotenv/config (installed dotenv/dist/config.cjs).
- apps/admin/src/app/layout.tsx — next-intl/server (installed next-intl dist).
- apps/mobile/src/features/workouts/model/encrypted-draft-storage.ts —
  expo-file-system/legacy (installed expo-file-system/build/legacy/index.js).
- packages/api-client/vitest.config.mts — vitest/config (installed vitest/dist).
- tooling/config/eslint-next.mjs — eslint-config-next/core-web-vitals
  (installed eslint-config-next/dist).

These are historical examples from the resolver audit. The mobile encrypted
draft adapter has since moved to the modern File API in #1849. Mobile ESLint
rejects literal legacy imports, re-exports, dynamic imports and require calls.

A disposable fixture proves actual rule regression, not just count drift.
Create apps/api/src/probe.js importing date-fns, and a fixture
node_modules/date-fns/package.json with type module and exports "." pointing
to ./dist/index.js (no main field). Create that target exporting a value.
Run the same entry root through the existing config and both candidates:

| Configuration              | Recorded edge                                | datetime-library-owner |
| -------------------------- | -------------------------------------------- | ---------------------- |
| Existing                   | Unresolved date-fns                          | Error                  |
| Exports + existing exclude | Missing edge                                 | No error               |
| Exports + scoped exclude   | Resolved node_modules/date-fns/dist/index.js | Error                  |

A first attempted generalized negative-lookahead exclusion was rejected by
Dependency Cruiser's slow-regex safety check; it is not a viable candidate.
A second temporary experiment replaced the broad exclude with the following
project-root and exact generated-directory exclusions (JavaScript string):

```js
const scopedExclude =
  '^(?:apps|packages|tooling)/[^/]+/(?:\\.next|\\.expo|dist|build|coverage|generated)(?:/|$)|^apps/api/src/infra/database/generated(?:/|$)|^packages/api-client/src/generated(?:/|$)';
```

It restored the forbidden fixture and every missing non-generated original
pair in the compared roots. The 131 remaining API pairs were all
#prisma/client; they resolve into the deliberately excluded generated
Prisma directory. This does not establish equivalence for generated-client
ownership or for arbitrary new nested build output directories. The
scope change also adds previously filtered dependency edges, so review
their original specifiers and all existing policies before promotion.

Mobile runtime profiles demonstrably differ: zustand in
apps/mobile/src/features/app-settings/model/app-settings-context.tsx
resolves to node_modules/zustand/index.js under the native candidate and
node_modules/zustand/esm/index.mjs under web. The uniwind import in the
Gluestack provider resolves to src/index.ts versus dist/module/index.js.
Do not use an API-specific global resolver or collapse platform conditions.

### Reproduce

From the pinned repository root after frozen install and Prisma generation,
use a temporary configuration outside the tracked tree. For each row,
choose entry, tsconfig (empty where absent), conditions and aliasFields as
listed above. For example, the API candidate with scoped exclusion:

```sh
entry=apps/api
config=$(mktemp --suffix=.cjs)
node - "$config" "$entry" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const [output, entry] = process.argv.slice(2);
const base = require(path.resolve('.dependency-cruiser.cjs'));
const tsconfig = entry + '/tsconfig.json';
const options = {
  ...base.options,
  ...(fs.existsSync(tsconfig) ? { tsConfig: { fileName: tsconfig } } : {}),
  enhancedResolveOptions: {
    exportsFields: ['exports'],
    conditionNames: ['import', 'node', 'default'],
    aliasFields: [],
  },
  exclude: {
    path: '^(?:apps|packages|tooling)/[^/]+/(?:\\.next|\\.expo|dist|build|coverage|generated)(?:/|$)|^apps/api/src/infra/database/generated(?:/|$)|^packages/api-client/src/generated(?:/|$)',
  },
};
fs.writeFileSync(output, 'module.exports = ' + JSON.stringify({ ...base, options }));
JS
pnpm exec depcruise --config .dependency-cruiser.cjs --output-type json "$entry" > /tmp/sa03d-baseline.json
pnpm exec depcruise --config "$config" --output-type json "$entry" > /tmp/sa03d-candidate.json
rm "$config"
```

For the first exports candidate keep base.options.exclude. Change conditions
and aliasFields for the appropriate row; keep all other rules/options.
Inspect summary.error and summary.violations rather than JSON-mode exit code
alone. For the small fixture described above, execute the CLI from its
temporary root with the absolute existing/configured config and bin paths;
no real dependency is installed or modified.

```sh
node - "$entry" <<'JS'
const fs = require('node:fs');
const entry = process.argv[2];
function measure(file) {
  const graph = JSON.parse(fs.readFileSync(file));
  const modules = graph.modules.filter(
    (m) => m.source.startsWith(entry + '/') &&
      !m.couldNotResolve && !m.source.includes('/node_modules/'),
  );
  const records = modules.flatMap((m) =>
    m.dependencies.map((d) => ({ ...d, source: m.source })),
  );
  return {
    sources: new Set(modules.map((m) => m.source)),
    pairs: new Set(records.map((d) => JSON.stringify([d.source, d.module]))),
    records: records.length,
    unresolved: records.filter((d) => d.couldNotResolve).length,
    rawErrors: graph.summary.error,
  };
}
const b = measure('/tmp/sa03d-baseline.json');
const c = measure('/tmp/sa03d-candidate.json');
const diff = (a, b) => [...a].filter((key) => !b.has(key));
console.log({
  before: { modules: b.sources.size, records: b.records, unresolved: b.unresolved, raw: b.rawErrors },
  after: { modules: c.sources.size, records: c.records, unresolved: c.unresolved, raw: c.rawErrors },
  missingSources: diff(b.sources, c.sources),
  addedSources: diff(c.sources, b.sources),
  missingPairs: diff(b.pairs, c.pairs),
  addedPairs: diff(c.pairs, b.pairs),
});
JS
```

### Promotion decision: NO-GO

Keep the existing workspace gate, AST checks and API shadow diagnostic as
they are. SA03d changes documentation only. Zero unresolved records can
conceal lost dependencies and cannot establish equivalent architecture
enforcement. Recommended bounded follow-up under #920/NM05:

1. Add the negative dist/build package fixture to the existing resolver
   regression tests. Pilot scoped exclusions in Shadow Mode, verify generated
   ownership separately and retain original-specifier coverage.
2. Reconcile API relative and exact test-edge classification with required
   policy, including unresolved relative paths and named app imports. Verify
   workspace-wide combined graph parity, manifest checks and all negative
   fixtures before proposing replacement or additive enforcement.
3. Review profile conditions, runtime/build/typecheck evidence and naming
   changes. Present an explicit promotion decision for owner approval; do not
   run multiple resolver profiles in required CI by default.

This audit neither authorizes a new mandatory gate nor claims build/runtime
parity. Keep the existing #920 open for the remaining evidence. SA04 remains
a separate implementation slice; do not couple storage work to resolver
promotion.

## SA03e — scoped artifact exclusions in API shadow (#920)

Reviewed main `5967d617aa9a6370af2ac275e4dfea6f7153312d`; both #1101
workflows passed at its exact PR head. The scoped exclusion experiment
from SA03d is now implemented only in the existing API shadow configuration.
Project-level build/cache directories and the two explicit generated-client
directories remain excluded. Installed dependencies' dist/build entries
remain visible; node_modules traversal stays disabled.

Run the same API-root diagnostic after frozen installation and Prisma
generation:

```sh
node scripts/dependency-cruiser-api-shadow.mjs
```

| Metric (apps/api/src entry root)    | Required-config baseline | SA03e shadow |
| ----------------------------------- | -----------------------: | -----------: |
| All graph modules                   |                      690 |          630 |
| Dependency records                  |                     2285 |         2468 |
| Unresolved records                  |                      620 |            0 |
| Unresolved Core-origin Core aliases |                       71 |            0 |
| Raw rule errors                     |                        0 |           77 |

The resolved API source sets still match. The 77 raw findings are classified
as before: 67 relative-rule alias misclassifications and ten existing
endpoint metadata test edges; zero retained rule violations and zero
cross-feature relative findings on this pinned graph.

The report now includes originalSpecifierPairs: unique source/original
specifier pairs missing from or added to the candidate, scoped to API
source. There are 295 added pairs and 125 missing pairs. All 125 missing
pairs use the exact #prisma/client specifier; missingOther is empty.
The missingPrismaAlias category is diagnostic, not a waiver, and is not
proof that every alias resolves to the intended declaration or target.
Generated output remains excluded; the separate authoritative AST
interface-persistence and inner-layer guards still check literal #prisma
imports including type-only records. Their existing negative fixtures
remain in place. The earlier SA03d figure of 131 is for the wider apps/api
root, not this src-root comparison.

A permanent disposable fixture in dependency-cruiser-api-shadow.test.mjs
covers forbidden date-fns and luxon exports resolving into installed dist
and build directories, a harmless installed dist import, and an excluded
generated Prisma target. Both baseline and candidate must report two
datetime-library-owner violations, and no non-Prisma original pair may
disappear in that fixture. Existing API and workspace-export fixtures
remain unchanged. No production package is installed by these fixtures.

Promotion remains NO-GO: original generated edges are not visible in the
candidate graph, the broader workspace/profile parity experiments are
not a maintained blocking gate, and API relative/test classification has
not been integrated into the authoritative combined policy. Continue to
use the existing workspace and AST gates. No change to runtime source,
package dependencies, the required config, CI workflows or generated
client ownership policy. Review the remaining parity work separately under
#920/NM05; SA04 storage is independent of this promotion decision.

## SA03f — generated boundaries and policy parity (#920)

Reviewed main `94e846f7cc1d0bd0a5bd97ca75af691474675ace`; both #1102
workflows passed at its exact PR head. Replace the exact generated-client
directory exclusions in the API shadow only with doNotFollow boundaries.
Retain incoming edges and resolved entrypoints without traversing generated
implementations. Project-level artifact exclusions and node_modules
traversal protection remain in place. The required config is unchanged.

After frozen install and Prisma generation, run:

```sh
node scripts/dependency-cruiser-api-shadow.mjs
```

| Metric (apps/api/src entry root)    | Required-config baseline | SA03f shadow |
| ----------------------------------- | -----------------------: | -----------: |
| All graph modules                   |                      690 |          631 |
| Dependency records                  |                     2285 |         2594 |
| Unresolved records                  |                      620 |            0 |
| Unresolved Core-origin Core aliases |                       71 |            0 |
| Raw rule errors                     |                        0 |           77 |

The non-generated resolved API source sets match. Original-specifier
comparison now has zero missing pairs and 295 added pairs. The 125
previously missing unique Prisma source/specifier pairs are restored.
The candidate has 126 incoming generated-client dependency records
(69 marked type-only), one generated entrypoint, and zero outgoing
generated edges. The entrypoint is marked non-followable and matches
doNotFollow. The difference between unique pair and record counts is
intentional. Generated entrypoints are reported separately rather than
counted as newly analyzed handwritten source modules.

The diagnostic reuses the authoritative named application and relative
workspace policy helpers against both graphs, rather than implementing
a new scanner. Both policy reports are empty on this pinned API-root
graph. The existing cross-feature relative check still uses original
specifiers, and the raw API graph classifications remain unchanged:
67 alias-related rule misclassifications and ten exact endpoint metadata
test edges, zero retained violations and zero relative findings.
These are report classifications, not changes to the required policy.

The updated fixtures verify all of the following:

- Exact named application imports and unresolved relative workspace
  paths remain visible to both policy helpers.
- The existing test-edge classification does not suppress other inward
  imports, private feature paths, cross-audience imports or actual
  relative feature violations.
- Forbidden installed dist/build exports remain visible.
- A type-only direct Prisma import from an API audience interface is
  rejected by the resolved database-import rule, while the generated
  implementation is not traversed and original specifier pairs are
  preserved.

The original API AST guards remain authoritative, particularly for
unresolved persistence specifiers and inner-layer ownership. A
doNotFollow boundary does not prove the correctness of generated
implementation code or semantic use of a type.

### Acceptance boundary

The API-root shadow has reached zero observed missing source/specifier
pairs and zero unresolved records. This is not workspace-wide policy
parity or authorization to promote the resolver. The 77 raw rule
findings still require an explicit policy integration decision; the
per-runtime experiments from SA03d are not a maintained combined gate.
Keep the current required CI unchanged and #920 open for remaining
evidence. Recommend deferring promotion until NM05 naming reconciliation
and a separate reviewed workspace-wide policy acceptance slice. SA04
storage can proceed independently; it does not require resolver promotion.
No runtime, dependency, CI workflow or generated-code ownership change
is included in SA03f.

## CLA11 — refreshed API shadow parity (2026-12-07)

Reviewed the stacked CLA10 head
[`11c63d17`](https://github.com/sauron9521/ovranto/commit/11c63d17adfc86784e2956c1024e4ab81c330b3f),
with a frozen offline install and generated Prisma Client. Run the same
`node scripts/dependency-cruiser-api-shadow.mjs` diagnostic before and after
the classification change. This is not a required-rule migration.

| Observation             | Baseline resolver | Shadow resolver |
| ----------------------- | ----------------: | --------------: |
| Graph modules           |               775 |             711 |
| Dependency records      |              2730 |            3082 |
| Unresolved records      |               761 |               0 |
| Unresolved Core aliases |                94 |               0 |

The independent AST inventory covered 668 source files and 3035 literal
specifier pairs. No source files or unexplained literal pairs were missing
from the candidate. Its 58 normalized Node protocol pairs were classified
by the existing exact protocol check; no computed imports were reported.
The graph source-set differences and named/relative workspace policy
findings were empty.

The raw shadow diagnostics remain 102 before and after. Of these, 90
represent Core aliases misclassified as relative imports; the classifier
now requires the exact resolved source target, not merely the same
feature directory. Two new metadata-only test imports for workout template
and folder controllers join the ten previously identified endpoint-policy
test edges. All twelve originate from the same test file and match the
exact original specifier and resolved target. The test only reads handler
metadata and does not invoke controller methods. These are diagnostic
classifications, not new enforcement exceptions or permission to import
interfaces from production inner layers.

Before classification refinement the report retained two unexplained
findings; afterward it retains zero, with zero relative Core crossings.
The raw resolver graph and blocking rules are unchanged. A new fixture
covers incorrect same-feature targets, unresolved aliases, dot segments,
relative imports and unauthorized metadata-test source/target combinations.

Retain the existing AST/Nest DI, workspace and client gates. This scoped
literal coverage does not prove symbol-level contract or runtime
resolution parity. Existing inner-layer allowances and all raw shadow
diagnostics remain visible; no new blocking-rule exemption, CI cutover,
issue closure or release approval. Owner #920 review and full required CI
are still necessary. This branch is stacked on CLA10, not an independent
merge to main.

## API shadow evidence — 2026-12-18

Reviewed main [b3dd8821](https://github.com/sauron9521/ovranto/commit/b3dd88214deb2727cc3460691ae31ac831618787). Run a frozen install and
`pnpm --filter @ovranto/api db:generate` before
`node scripts/dependency-cruiser-api-shadow.mjs`. The CLI checks the generated
Prisma entrypoint. This is a local diagnostic run.

| Observation             | Baseline | Candidate |
| ----------------------- | -------: | --------: |
| Graph modules           |      901 |       813 |
| Dependency records      |     3392 |      3916 |
| Unresolved records      |     1045 |         0 |
| Unresolved Core aliases |       96 |         0 |
| Raw rule findings       |        0 |       104 |

The candidate's 104 raw findings comprise 92 exact-target Core alias
classifications and 12 exact endpoint metadata test edges. Retained findings
and relative Core crossings were zero. Source-set differences were zero in
both directions. The independent AST inventory covered 765 files and 3859
literal pairs, with zero computed imports, missing sources or unexplained
candidate pairs. It classified 63 Node protocol representations. The candidate
added 499 source/specifier pairs relative to the baseline and missed none.
Both workspace policy reports had zero named or relative findings. One
generated entrypoint had 164 incoming edges.

The baseline's zero raw findings do not establish equivalent resolution.
These observations do not prove runtime or symbol-level parity. Keep the
current blocking gates and shadow mode. #918/#920 remain open for owner review
of residual policy and acceptance evidence.
