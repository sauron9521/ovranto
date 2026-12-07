# Knip and Turborepo diagnostic pilot

This is a **report-only**, manually triggered audit. It does not change the
protected GitHub CI checks, delete dependencies, alter production code or execute
Turborepo build/test tasks. The existing `scripts/ci-select.mjs` continues to
fail closed on unknown or cross-cutting changes.

## Run locally

Use Node.js 24 and the repository's pinned pnpm version:

```bash
pnpm install --frozen-lockfile
pnpm --filter @ovranto/api db:generate
pnpm knip:report
pnpm --silent turbo:plan > turbo-plan.json
```

- `pnpm knip:report` scans the entire monorepo for candidates and intentionally
  exits successfully **only for lint findings**. Invalid configuration and
  internal Knip failures still exit nonzero.
- `pnpm knip` is a strict local audit. It exits nonzero when it finds issues;
  it is **not** wired into required CI while the baseline is being reviewed.
- `pnpm turbo:plan` prints machine-readable JSON for `lint`, `typecheck` and
  `build` tasks using `--dry=json`. It never executes those tasks.
- Do not run Knip `--fix` or delete packages based on its output without
  checking all runtime imports, manifests, platform-specific entrypoints,
  generated source and real E2E usage.

The Knip config disables automatic Playwright config loading in **Admin
and Web** because their real-API/staging/integration configs require protected
runtime environment variables or a disposable test database at import time.
Their Playwright configs and E2E specs are listed as **static entrypoints**:
Web includes both `e2e/specs/**/*.spec.ts` and
`e2e/integration/**/*.spec.ts`. This lets Knip follow imports from real
browser tests without executing database guards during the audit. Ordinary
Web/API/browser tests and protected staging smoke are unaffected.

The [first manual audit](https://github.com/sauron9521/gym-platform/actions/runs/45363672094)
reported **35 potentially unused files**; 19 were real Web integration
`*.spec.ts` files, with supporting fixtures and the integration Playwright
config also flagged. A temporary full Knip check in
[PR #706 CI](https://github.com/sauron9521/gym-platform/actions/runs/45368694507)
confirmed **14 unused-file findings** after the Web entrypoint configuration,
with none of those integration suites, fixtures or config among the findings.
The temporary diagnostic test is removed from the final PR; this is
**false-positive triage**, not proof that the remaining 14 files are dead
or permission to delete dependencies or enable blocking Knip rules.

## Observed starting point (main, November 2026)

A clean isolated checkout, with Prisma Client generated, reported a nonzero
number of potentially unused files, exports and dependencies. Some findings
include real Web Playwright integration specs and generated or platform-specific
modules, so **Knip findings are not verified deletions**.

A Turborepo dry-run of `lint typecheck build` planned **33 tasks across 11
workspaces** (11 each for lint, typecheck and build). This is a graph plan, not
runtime cost or a measurement of affected-only CI.

## Manual GitHub workflow

Run **Tooling / Knip, Turborepo, and dependency-cruiser (manual)** from the
Actions tab on a reviewed `main` commit. It uses read-only GitHub
permissions, generates only a local Prisma Client, creates Knip, dependency
boundary and Turbo diagnostic artifacts, prints a summary and retains evidence
for seven days. It is not a deployment or production-readiness approval.

The Knip report is no longer capped at 12 findings per issue type. The
manual workflow uses the native compact and JSON reporters in a single Knip
invocation: `knip.txt` is human-readable and `knip.json` is the machine-readable
artifact for complete per-workspace triage. No custom report parser or second
Knip scan is required. Findings remain advisory; configuration or internal
errors still fail the diagnostic. Use the full artifact from a fresh run
before claiming an updated unused-file count.

The additional **Turbo affected shadow comparison** accepts optional
`base_sha` and `head_sha` inputs on the manual workflow. Leave **both empty**
to compare the latest checked-out `main` commit against its first parent
(`HEAD^1...HEAD`), or supply **both full 40-character commit SHAs** to
compare an earlier, nonempty range from the checked-out `main` history.
Git ancestry and reachability from the checked-out commit are validated before
running Turbo; shallow, unrelated, partial or identical ranges fail closed.
Run the workflow from the **main** branch, not an arbitrary unreviewed ref.

Both comparators use the exact same SHA range through `TURBO_SCM_BASE` and
`TURBO_SCM_HEAD`. The workflow fetches full Git history and writes
`turbo-affected-plan.json` and `turbo-affected-comparison.json` as artifacts,
with missing application/client packages in its summary. This runs **no
build, lint or test tasks** and never changes required CI routing, outputs or
branch protection.

For broader evidence from **one manual run**, set `history_samples` to 1–8
(default: `0`, disabled). The report-only comparison scans at most 80 recent
first-parent commits in the checked-out `main` history and selects up to the
requested number of **distinct change categories** (API, Web, Mobile, shared
packages, OpenAPI, docs, lockfile, cross-cutting or mixed changes).
Each selected commit is compared with its first parent using the existing
`ci-select.mjs` classifier and a separate `turbo --affected --dry=json`
plan. It writes `turbo-affected-history.json` and a summary of potential
missing application/client packages. Every comparison is bounded and performs
**no lint, typecheck or build work**. If Git history is insufficient or a
Turbo invocation fails, the diagnostic job fails rather than claiming parity.

A category appearing in the historical report is **not** proof of CI routing
parity for all PRs in that category. Current Turbo workspace definitions are
used for all historical ranges. Carefully inspect discrepancies and compare
with independent CI/E2E requirements before making any routing changes.

The JSON plan describes lint/typecheck/build task selection, **not** API
integration tests, release security checks or actual required-job scheduling.
Extra/missing packages indicate a difference to review, not proof that either
selector can safely replace the other. Historical ranges use the **current
checkout's** workspace configuration for the dry-run graph, not a rebuild of
the historical repository state. Treat old-range comparisons as exploratory
and use recent main commits when assessing parity. One run does not prove
parity across all PR classes; collect examples for API, Web, Mobile, OpenAPI,
shared packages, lockfiles, docs-only and mixed changes before a migration.

For a complete inventory of the current top-level `scripts/` modules, their
replacement candidates and safety gates, see the [custom script replacement
audit](../audits/custom-scripts-replacement-audit.md).

## Knip follow-up: restore missing Vitest coverage

After the [Web Playwright entrypoint fix](https://github.com/sauron9521/gym-platform/pull/706),
the verified Knip unused-file count was **14**, down from 35. Two kinds of
remaining findings exposed **real test-discovery gaps**, not dead source code:

- `packages/design-tokens/vitest.config.mts` included only
  `test/**/*.test.mjs`, omitting two existing `test/**/*.spec.mts` suites.
  Those suites check generated CSS/native palette parity, semantic colors and
  text contrast. The package's ordinary `pnpm test` now discovers both suffixes.
- `apps/web/vitest.components.config.mts` included only component
  `*.test.tsx`, omitting the existing
  `test/components/workout-set-mutation-feedback.test.ts` suite. The Web
  component test command now includes both `*.test.tsx` and `*.test.ts`.

The correct fix is to **run these tests**, not to delete them or merely suppress
Knip warnings. Confirm CI actually executes the newly discovered tests; any
test failures must be fixed within their owning workspace before this change
is eligible to merge. `packages/api-client/test/contract-types.test.ts`
remains a compile-time contract included in that package's `tsconfig.json`,
not a Vitest runtime test. Remaining unused-file findings require separate
review and should not be mass-deleted.

## Verified full report after PR #708 (2026-11-24)

[Manual run #45375253633](https://github.com/sauron9521/gym-platform/actions/runs/45375253633)
on main commit `178bb675b97d7098b1b4a8afcb41295687afd555` succeeded and
published both compact and JSON Knip reports. The unused-file count fell
from 35 to 14 after the Web integration entrypoints and to **11** after
restoring Vitest discovery in PR #707.

Five findings are confirmed non-import entrypoints: the Admin and Web
Playwright mock servers (launched by their respective webServer commands),
the API OpenAPI exporter (compiled then executed by docs:openapi), the
disposable Admin browser database seed (explicit CI tsx command), and
the API-client compile-time contract (included in tsc, not runtime Vitest).
List these exact paths as static Knip entrypoints rather than suppressing
whole directories or executing protected configuration. The existing
disposable database guard remains unchanged.

A subsequent manual audit must confirm the new count. The other six
unused-file candidates, dependency and export findings remain unverified;
do not remove them based solely on this report. Turbo again selected zero
task packages for a tooling-only change where conservative CI required
seven application/client workspaces.

## Verified manual pilot result (2026-11-24)

[Manual run #45363672094](https://github.com/sauron9521/gym-platform/actions/runs/45363672094)
completed successfully, but its Turbo shadow comparison found a **seven-workspace
gap on workflow/tooling-only changes**: conservative CI correctly required a
full scan, while Turbo's source task graph selected zero packages. Five distinct
historical categories were available in the last 80 commits; API, Landing,
docs and one mixed/manifest category had no missing application/client
packages. **Full replacement of `ci-select.mjs` by Turbo affected is NO-GO.**

See the [evidence, exact SHA ranges, limitations and follow-up gates](../audits/turbo-affected-shadow-evidence-2026-11-24.md).
A successful manual diagnostic does not imply scope parity or authorize any
change to required CI.

## Prisma generated runtime dependency

Keep `@prisma/client` in the API production dependencies. The `prisma-client`
generator writes TypeScript into `src/infra/database/generated/prisma`, and
application code imports the generated client through `#prisma/client`.
Prisma 7 requires the runtime package even though Knip's source analysis may
report it as unused. The API workspace has one explicit `ignoreDependencies`
entry for this package; do not broaden it to Prisma packages or other workspaces.
The production build, Prisma generation and database integration tests remain
required. Revisit this exception if the generator or Prisma runtime changes.
See the [Prisma 7 upgrade guide](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7).
A new manual audit is needed to confirm the corrected finding count.

## Verified manual audit after PR #734 (2026-11-24)

[Run #45393103809](https://github.com/sauron9521/gym-platform/actions/runs/45393103809)
on main `1b66a854806a3f1ad769c06a70b28f98e45c31a9` completed successfully.
Counts below are individual findings from the JSON artifacts, not compact
report file groups, compared with run #45375253633.

| Finding                     | Previous | Current |
| --------------------------- | -------: | ------: |
| Unused files                |       11 |       2 |
| Unused runtime dependencies |       11 |       0 |
| Unused devDependencies      |        8 |       4 |
| Unlisted dependencies       |        5 |       5 |
| Unused exports              |       36 |      37 |
| Unused exported types       |       35 |      35 |
| Total                       |      106 |      83 |

The two file findings are required: `apps/api/src/main.ts` is the Nest
bootstrap compiled to `dist/main.js`, and `tooling/vitest/node.d.mts` is the
TypeScript declaration companion of the shared `node.mjs` helper used by
Admin, Landing, Web and Mobile Vitest configurations. Register the bootstrap
as an explicit API entrypoint and ignore only the declaration file for file
findings. The new `enableOpenApi` export finding is consistent with the
missing bootstrap entrypoint; do not remove that export. Confirm all three
findings in a fresh audit before reporting them resolved.

The dependency-cruiser graph gate passed. Turbo planned 33 tasks, but the
shadow comparison again missed all seven required application/client
workspaces on the tooling-only change. Replacing CI selection remains NO-GO.

## Shared Vitest DOM renderer ownership

Admin, Landing, Trainer and Web each declare their own Testing Library and
React dependencies. Their Vitest configuration resolves the renderer from
the owning application, then passes the same absolute path to the shared
Vite alias helper and test-only CommonJS setup via `GYM_VITEST_DOM_RENDERER`.
This removes the shared setup's implicit dependency on root hoisting without
adding a second React ownership policy. A missing or nonabsolute renderer
path fails closed. The Mobile native renderer, test discovery, DOM environments
and production imports remain unchanged. Confirm the four component suites,
Mobile tests and the next Knip report before claiming the finding resolved.

## Expo native configuration findings

The manual audit reported `expo-updates` and `expo-system-ui` from Mobile
app config. These findings require different decisions. The approved native
[release channel policy](../../apps/mobile/docs/release-channels.md) does not
enable OTA; EAS channel names alone do not require an update runtime.
Ignore only `expo-updates` in the Mobile Knip workspace until a reviewed OTA
implementation requires it. Do not install or enable OTA to satisfy Knip.

`expo-system-ui` is a real missing native dependency because `app.json`
sets `userInterfaceStyle` to `automatic`. Expo documents the requirement
for Android appearance. Track the SDK-compatible installation, actual
lockfile generation and Android verification in
[issue #742](https://github.com/sauron9521/gym-platform/issues/742).
Keep this finding visible until it is resolved. Do not hand-author new
native package resolutions or claim real-device verification from CI alone.

## Intentional Users public type exports

Keep `AccountCapabilities` and `AccountCapabilitySnapshot` exported from
`apps/api/src/modules/users/public-api.ts`. Issue #360 establishes this
entrypoint as the stable cross-feature capability contract. The
[Users module documentation](../api/modules/users.md) explicitly directs
consumers to import the snapshot and result types from this public boundary,
not the private policy. Current callers use the function with inferred
types; the absence of explicit type imports does not invalidate the contract.
Do not remove these types or introduce artificial consumers to silence Knip.
Recheck the findings in a fresh report before considering any narrowly
scoped exception. No broad export exclusions are added.

## Repeat audit after script consolidation (2026-11-24)

A fresh isolated checkout of [main `599b030`](https://github.com/sauron9521/gym-platform/commit/599b0305c3272ae796fb6d33925bcc8196bb7b99)
was scanned locally with Node 24.22.3, pinned pnpm 12.18.0 and Knip 6.48.0.
Frozen installation and API Prisma Client generation succeeded. Both scans
used `pnpm exec knip --no-exit-code --no-progress --reporter json` and exited
zero. Counts are individual JSON findings, not grouped file entries.

| Finding                     | Previous CI | Main | Candidate |
| --------------------------- | ----------: | ---: | --------: |
| Unused files                |           2 |    0 |         0 |
| Unused runtime dependencies |           0 |    0 |         0 |
| Unused devDependencies      |           4 |    0 |         0 |
| Unlisted dependencies       |           5 |    1 |         1 |
| Unused exports              |          37 |    0 |         0 |
| Unused exported types       |          35 |    4 |         2 |
| Total                       |          83 |    5 |         3 |

No other issue categories were reported. Repository-wide reference search
confirmed that `PublicationActor` and `PublicationProgramStatus` are used
only within `publish-program.port.ts`. Make those aliases module-private;
the exported command and port still use them and their structure is unchanged.
API typecheck, all eight targeted publication use-case tests and
`git diff --check` passed locally. The second scan reported only the two
intentional Users public types and the outstanding `expo-system-ui` finding.

Keep the Users public types as documented above. Keep the Mobile dependency
finding visible under #742 pending the SDK-compatible installation and native
verification. No dependency removals, new Knip exclusions, runtime changes or
required CI changes are justified by this audit. These are local results on
the stated checkout and candidate source, not a fresh GitHub Actions result.
Full required CI and owner review remain necessary before merge.

## Next safe steps

1. Review the Knip baseline by workspace, confirm real entrypoints and
   generated files, and narrow false positives with explicit configuration.
2. Validate actual dependency removals one at a time with relevant tests.
3. Compare `turbo run <task> --affected --dry=json` plans to the existing
   conservative `ci-select.mjs` scope matrix on representative PR changes.
4. Only after parity is demonstrated consider replacing affected selection or
   enabling a narrowly scoped blocking Knip rule. Keep required Quality, API
   and Web E2E gates unchanged during the pilot.

## CLA01 — source duplication baseline (2026-12-07)

The manual Tooling workflow now proposes an additional advisory jscpd scan
alongside the existing Knip, dependency-cruiser and Turbo diagnostics
([#711](https://github.com/sauron9521/ovranto/issues/711)). The approved
Library-first sequence remains independent. The scan does not change required
CI gates, dependencies of applications or the workspace lockfile.

- Scanner: [jscpd 5.4.3](https://www.npmjs.com/package/jscpd/v/5.4.3),
  invoked through an exact-version npm exec package with lifecycle scripts
  disabled. Its platform binary is fetched through npm; this is not a
  workspace-lockfile-pinned dependency. No semantic or remote analysis.
- Scope: JavaScript, JSX, TypeScript and TSX under apps, packages, scripts
  and tooling. Exclude generated artifacts, dependency/build/coverage
  directories, declarations, tests, fixtures and E2E directories.
- Clone detection: mild mode, at least 10 lines and 70 tokens. Findings
  do not change the exit status; a scan error, empty scope or missing JSON
  report fails the diagnostic. No auto-fix, threshold or ratchet.
- Artifacts: jscpd.txt and jscpd/jscpd-report.json in the existing
  tooling-audit artifact (seven-day retention). The job summary identifies
  the checked-out commit; retain the JSON and Knip reports from the same
  run for comparison. Reports may contain source fragments; review access
  before sharing outside the repository.

Run the manual workflow on a reviewed main revision after merge. Record
the exact SHA, scanner version, scope, analyzed files/lines and clone
findings. Compare the known Athlete/Mobile received-template parser pair
as a sanity check. The first successful run is evidence collection, not
acceptance of all reported clones. Review each candidate for ownership,
authorization, platform differences and test coverage before proposing a
replacement or shared package. Do not delete or suppress intentional
duplicates automatically. Reassess scanner licensing, distribution,
dependency integrity and ongoing maintenance before promoting the pilot
to any enforced gate.

This change prepares the diagnostic; it does not claim a measured clone
count or a fresh Knip baseline. Runtime verification and first baseline
collection are separate follow-ups.
