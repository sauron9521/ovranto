# CI: affected workspaces and required checks

Pull requests use a conservative change selector in `scripts/ci-select.mjs`.
The selector compares the PR head against its merge-base with `main`, using
complete Git history (`actions/checkout` with `fetch-depth: 0`).

## Pull request routing

The table describes the explicit application/client scopes returned by the selector. Shared package checks and Turbo task dependencies may add work beyond these scopes. Root tooling contracts, formatting and i18n catalog tests run even for documentation-only changes. Reviewed isolated fixture paths are the narrow exception to the full infrastructure fallback, described below.

| Changed files                                                                                             | Selected scopes                           | API E2E / coverage / Docker | Vulnerability audit |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------- | ------------------- |
| `apps/api/**`                                                                                             | API                                       | Yes                         | Yes                 |
| `apps/athlete/**`                                                                                         | Athlete Web                               | No                          | Yes                 |
| `apps/website/**`                                                                                         | Landing                                   | No                          | Yes                 |
| `apps/admin/**`                                                                                           | Admin                                     | No                          | Yes                 |
| `apps/trainer/**`                                                                                         | Trainer                                   | No                          | Yes                 |
| `apps/mobile/**`                                                                                          | Mobile                                    | No                          | Yes                 |
| `packages/api-client/**`                                                                                  | Client, Web, Admin, Trainer, Mobile       | No                          | Yes                 |
| `packages/ui-web/**`                                                                                      | Web, Admin, Trainer, Landing              | No                          | Yes                 |
| `packages/design-tokens/**`                                                                               | Web, Admin, Trainer, Landing, Mobile      | No                          | Yes                 |
| `packages/i18n/**`                                                                                        | All six apps (API uses mail translations) | Yes                         | Yes                 |
| `tooling/config/**`                                                                                       | Web, Admin, Trainer, Landing              | No                          | Yes                 |
| `apps/api/openapi/**`                                                                                     | API, Client, Web, Admin, Trainer, Mobile  | Yes                         | Yes                 |
| `.github/dependabot.yml`                                                                                  | No application scopes                     | No                          | Yes                 |
| Known documentation paths (see below)                                                                     | No application scopes                     | No                          | Yes                 |
| Root lockfile, root config, CI, non-doc infra except listed fixtures, `packages/domain/**`, unknown paths | Full                                      | Yes                         | Yes                 |

The explicitly listed monitoring shadow fixtures, evidence scripts and platform test use the required offline Alloy, Compose and Prometheus validation. A PR limited to those files and documentation skips application checks. The same validation runs for full main and manual CI, and for PRs changing the selector, the main CI workflow or the manual shadow workflow. Production monitoring, unknown paths and CI files still select full regression.

Dependabot configuration-only changes run the required repository tooling, including a YAML contract for managed ecosystems, directories and version-update grouping. The vulnerability audit also runs on configuration-only PRs, just as on every other PR.

For mixed PRs, selected scopes are unioned. Landing is not an OpenAPI consumer. Empty diffs select full scope; invalid or unavailable base/head commits fail classification, and required result gates fail closed. Renames are compared as deletion and addition, so both old and new paths contribute to scope.

The documentation exemptions cover `docs/**`, root Markdown files, `infra/**/*.md`, `apps/mobile/docs/**/*.md`, `apps/api/test/README.md`, and the top-level README in API, Athlete Web, Admin, Trainer, Landing, Mobile and API Client. Other app-local Markdown selects its application. Unknown package paths fall back to full checks. In a mixed PR, each changed path is classified independently.

API E2E uses two PostgreSQL/Redis jobs with a Vitest sequencer that balances whole spec files using measured runtimes. New specs receive a default estimate and enter the same partition. Shard 1 runs the shared E2E typecheck, schema drift and OpenAPI checks, and restore drill. An unsharded local API E2E run still includes the entire suite.

The separate Web integration workflow runs four real-API browser shards when full, API, Web, Trainer or client scope is selected. It spreads whole specs using measured wall times, including disposable server startup, and an estimate for new files. Each spec still gets its own Playwright invocation. Its stable result gate remains present even for intentional skips. Admin and Landing have separate browser checks inside CI; Mobile Metro and native manual testing remain distinct.

The Admin browser job also runs when API changes touch `src/core/auth/`, `src/common/auth/`, API bootstrap and HTTP/origin configuration, the session or MFA Prisma schemas, or the Admin browser seed fixture. These paths enable the Admin browser smoke with real PostgreSQL while workspace tasks keep the API scope. `Quality / Node 24` enforces the browser result using the same selector output.

The selector and CI configuration are cross-cutting paths. The Redis upgrade rehearsal runs on PRs touching `infra/docker/compose.yaml`, `scripts/test-redis-upgrade.sh`, `scripts/ci-select.mjs` or `.github/workflows/ci.yml`; it is not an unconditional main-push job. Main pushes and manual dispatch retain full workspace and release-source verification.

## Required status checks and release safety

- Every push to `main` and manual CI dispatch selects full scope. The Redis upgrade rehearsal remains PR-specific. This preserves
  the exact-commit release/GHCR eligibility requirement.
- `Quality / Node 24` remains the always-running required branch check and
  fails if change classification fails.
- `API e2e / PostgreSQL 17` remains the required status check, but now acts
  as a result gate. For API-impacting PRs, it requires both the real
  `API e2e suite / PostgreSQL 17` and API coverage to pass. For frontend/docs-only PRs, it
  verifies that both jobs were intentionally skipped, not cancelled or failed.
- API coverage, Docker, migration, operational, observability, staging and
  readiness jobs run only for API-impacting PRs (and all main pushes).
- Dependency audits run on every PR, main push and manual CI dispatch, independently of dependency-change classification. The Quality gate requires a successful fresh audit, including for docs-only changes. A separate scheduled audit checks the default branch daily at 04:17 UTC without app builds.

## Verify locally

Run `pnpm test:tooling scripts/ci-select.test.mjs` from the repository root for routing unit tests.
The `CI / Determine affected workspaces` step records the selected scope
in the GitHub Actions job log.

The CI refactor does not change `main` protection rules or automatic
publishing. Deployment and release approval remain separate workflows.

## Build caching and removal of duplicate tests

The `Quality workspaces / Node 24` job restores two independent hosted build
caches: Turborepo task results and the four Next.js incremental caches. API-only
and mobile-only PRs do not download Next.js caches. Documentation-only runs skip
both. The CIO05 v2 keys included OS, architecture, exact Node version, dependency
graph and UTC day. CIO21 below replaces the daily Turbo key with a source
fingerprint; Next remains daily. Restore prefixes never cross the dependency
graph. Only successful main pushes publish missing snapshots. PRs read
compatible snapshots without uploading their own. The first run after a
graph change can be cold. Local runner caches were retired after CIO24.

API Docker and API migration jobs now explicitly restore the hosted pnpm store
after setting up pnpm. All installs remain frozen. Compare restore, save and
build time using the performance report before expanding this policy.

Only build caches are stored. Dependencies (`node_modules`), Prisma
generated files, credentials, test databases and coverage reports are
never added to the build cache.

API unit tests already run with coverage thresholds in
`API Coverage / Critical modules`. The workspace quality job runs the selected frontend/client tests (and Domain in full scope) without repeating API unit coverage.
The protected `API e2e / PostgreSQL 17` check **requires both** the
real PostgreSQL E2E suite and API coverage to succeed when API files
are affected; it fails if either fails or is missing.

Workspace test tasks are marked `cache: false` in `turbo.json` so
tests always execute on pushes to `main`. Builds, lint and typechecks
may reuse correctly hashed Turborepo results. The vulnerability audit
does not restore the pnpm package store because it only reads the
lockfile and queries the registry.

## Parallel fast feedback

The expensive workspace formatting, lint, typecheck, tests, and build run in the
`Quality workspaces / Node 24` job as soon as change classification succeeds.
The existing branch-protected `Quality / Node 24` name remains the result gate:
it fails closed unless workspace quality, security audit,
Mobile Metro, Web fixture-browser, Admin/Landing browser and API operations jobs all have their expected results.
The required API and real-API browser gates remain independent and unchanged.
This split does **not** skip tests or change release-source CI requirements.

## Policy selector versus Turborepo affected

The current CI uses explicit Turbo filters chosen from the conservative selector, not `turbo --affected` as a replacement. Shared UI typecheck is included whenever Web scope is selected, and i18n is included for frontend scopes. The selector has policy obligations that a task graph alone cannot infer (security, database, operational and release checks).

The [observed Turbo shadow audit](../audits/turbo-affected-shadow-evidence-2026-11-24.md) found a cross-cutting change that selected zero Turbo packages while the policy required seven application/client workspaces. Direct replacement remains NO-GO. Use the [manual tooling audit](tooling-audit.md) for further diagnostic comparisons without changing protected checks.

## CI performance baseline and release evidence

Run `GITHUB_REPOSITORY=sauron9521/ovranto node scripts/ci-performance-report.mjs 8`
with an authenticated GitHub CLI, or dispatch CI performance report on main.
The read-only report samples the latest successful PR and main push runs for CI
and Web Integration independently. It reports run IDs, sample counts, median
and nearest-rank p95 elapsed seconds (run start to last successful job), summed
successful job seconds, skipped job counts and per-job timing distributions.
These are execution timings, not billed minutes or a failure-rate measure.
Compare equivalent affected scopes and runner environments before changing gates;
the small successful-run sample is descriptive, not a performance guarantee.

Manual API/full-stack candidate creation and GHCR publishing require successful
latest main push evidence from both CI and Web Integration for the exact source
SHA. Missing, incomplete, mismatched or non-green evidence blocks the operation.
The workflow IDs are repository-specific. Historical artifact verification
retains its previous CI evidence contract; this change does not retroactively
rewrite signed evidence. Required branch check names and full main CI are unchanged.

## Scoped infrastructure contracts (CIO02–CIO04, first increment)

The root Tooling contracts job retains Vitest, documentation and architecture
checks. The former full-scope rehearsal steps now run in three independent
required-result jobs:

- Infrastructure contracts: OpenTofu, Ansible, SSH, bootstrap and systemd.
- Staging contracts: isolated environment, digest, stateful services, SMTPS,
  integrated and home Compose models and data continuity.
- Recovery contracts: PostgreSQL PITR, pgBackRest, Redis, Restic,
  Alertmanager and six-image archive integrity.

All three run on every main push, manual dispatch and cross-cutting PR.
On other PRs, only the reviewed exact paths in `isolatedFixtureScopes` in
`scripts/ci-select.mjs` select a dedicated rehearsal group. Scope selection
is additive for mixed changes. New/unrecognized paths, actual infrastructure
configuration, shared fixture helpers, CI and lockfiles still select full
regression. The original Windows pre-push output and Windows Metro routing
were subsequently retired or migrated in CIO23 below.

The Quality gate requires successful results from all selected groups and
explicit skips for non-selected groups. The three protected check names,
full main regression, database isolation and release evidence are unchanged.
No checks have been removed. Parallel rehearsal jobs add runner setup
overhead; compare actual elapsed and runner-seconds with the performance
report before widening the allowlist. This increment does not establish a
measured performance improvement.

## Docker build reuse (CIO06, first increment)

The API Docker job builds runtime and migration images with exact checkout
revision and target labels. Full-scope CI invokes the disposable full-stack
rehearsal with `--reuse-ci-api`: both local images must exist, match the
checkout SHA and have distinct immutable image IDs. They are retagged by ID
into the random rehearsal project; only the four frontend images are built
by Compose. Missing or mismatched images fail closed. Cleanup removes only
the rehearsal tags and disposable resources, not the source CI tags.

Local default/load rehearsals and signed release verification remain
unchanged. At this increment the four separate frontend Docker smoke jobs
remained independent; CIO20 below changes their full hosted routing. This
avoids two repeated API build invocations without
transferring images across runners or weakening release evidence. Layer-cache
hits may already make repeated builds inexpensive; compare job and step
timings before consolidating additional builds.

## E2E shard rebalance (CIO07)

Five successful main runs per workflow on 2026-12-04 UTC were sampled.
API runs: 47436252505, 47434916666, 47433498223, 47431654913, 47430500247.
Web runs: 47436252506, 47434916670, 47433501549, 47431654885, 47430500256.
Median total job times were API 243/205 seconds and Web 158/133/170/138
seconds (in shard order). The shard-1-only API preflight and restore steps
had a combined median of approximately 29 seconds.

API weights now cover all 102 discovered files from five successful shard
logs (two to three measurements per file; one log download timed out).
The median inter-file overhead estimate is rounded to 650 ms, the fixed
shard-1 overhead to 30 seconds, and new specs use a 2-second test estimate.
Web weights cover all 21 specs from three complete successful runs, using
elapsed time from each spec start to Playwright completion; the runner now
also emits explicit numeric timing records.

Replaying the old and new assignments against the same rounded measurements:

| Suite                                 | Old modeled shard load (seconds) | New modeled shard load (seconds) |
| ------------------------------------- | -------------------------------- | -------------------------------- |
| API, including fixed shard-1 overhead | 194.2 / 145.1                    | 169.3 / 170.0                    |
| Web, excluding common job setup       | 73 / 58 / 95 / 58                | 70 / 70 / 76 / 68                |

These are modeled loads, not measured post-change speedups. Retain two API
and four Web shards, isolated databases, migrations, seed, full test
coverage and required gates. API build in each Web shard took only about
7–8 seconds; cross-runner build artifacts or a shared mutable database
are not justified by this evidence. Re-measure after merge before changing
shard counts or setup architecture.

## Shared workspace setup (CIO08)

The local composite action `.github/actions/setup-workspace/action.yml`
centralizes Node 24, pnpm and dependency store setup for 15 install jobs
across CI and Web integration. Checkouts remain explicit with credentials
disabled; frozen dependency installs remain explicit in each caller, after
setup. In particular, the workspace quality job still restores build caches
before installing dependencies. At this increment, hosted Linux and Windows used the pnpm store
cache, while the trusted Linux self-hosted runner uses its existing local
store. The nested external actions use the reviewed immutable pins already
used by the repository. The independent dependency-security audit and
release workflows are outside this increment. Job names, conditions,
permissions and required gates are unchanged.

## Reusable release and staging orchestration (CIO09, first increment)

The four manual release and publication workflows share
`scripts/require-release-ci.sh`, which fetches exact-source main CI and Web
Integration evidence and calls the existing fail-closed validator. It runs
in the original job, after the existing source and confirmation checks and
before any build or registry push. Signing workflow paths, artifact names,
permissions and verification remain unchanged.

The two read-only single-release staging entrypoints delegate to
`reusable-staging-rehearsal.yml` through same-commit local workflow calls.
The reusable job validates caller identity, exact checkout SHA, hosted
runner, mode and confirmation before registry authentication; the existing
signed-image validators still run, including the legacy repository NO-GO.
No secrets are inherited and only read permissions are granted. The original
dispatch options and workflows remain distinct. Two-release rollback,
canonical rollback evidence, publication signing and production boundaries
are deliberately not moved. Runtime acceptance of this reusable staging
workflow requires a separately authorized eligible manual rehearsal.

## CI execution policy (CIO11)

| Lane              | Trigger                                                                      | Scope                                                                                           | Release evidence           |
| ----------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------- |
| PR                | Pull request to main                                                         | Affected scope, root contracts and fresh vulnerability audit                                    | No                         |
| Main              | Each main push                                                               | Full existing CI and real-API Web integration                                                   | Yes, exact SHA, both green |
| Manual CI         | Explicit dispatch                                                            | Full existing CI and Web integration                                                            | No                         |
| Scheduled         | Daily dependency audit; weekly Redis compatibility and CI performance report | Bounded read-only diagnostics, no full regression                                               | No                         |
| Release / Publish | Explicit reviewed main dispatch                                              | Exact successful main push CI and Web evidence plus existing signed artifact/confirmation gates | Consumes evidence          |

PR concurrency groups use the PR number and cancel superseded revisions.
Main push groups use the exact source SHA, not the branch name. GitHub's
concurrency queue can replace a pending run even with cancellation disabled;
different main commits therefore must not share a group. Manual runs use
their run ID and cannot replace main-push evidence. This may consume more
runner minutes during rapid merges, especially on a single self-hosted runner.
No required checks or full main regressions are moved to scheduled lanes.

The daily lockfile audit remains at 04:17 UTC. A weekly disposable hosted
Redis 7-to-8 upgrade/restore rehearsal runs Sunday at 03:47 UTC, refreshing
the same moving upstream image tags used by the existing targeted PR test.
The performance report runs Monday at 05:37 UTC; neither scheduled run
replaces exact-source main CI. These schedules are UTC, not guaranteed
start times. No live staging, production, native-device credentials or
registry writes are scheduled. The additional weekly check has a bounded
10-minute timeout; measure actual cost before increasing cadence.

Do not narrow main or accept nightly evidence for release until a separately
reviewed release-evidence migration proves equivalent exact-commit coverage.

## Self-hosted cache and remote-cache readiness (CIO12, historical)

The following describes the retired pilot. The owner decision after CIO24
supersedes the routing switch and local cache implementation; see below.

The existing opt-in `OVRANTO_CI_RUNNER` switch is unchanged. GitHub-hosted
runners remain the default operating mode. A dedicated trusted Linux
runner is required for the self-hosted option; repository privacy alone
does not isolate untrusted jobs. Do not share a production or staging
host, credentials, Docker daemon, or runner account with CI.

The local v2 build cache uses the hosted dependency-graph fingerprint
and exact Node 24 patch version. It retains one slot per approved path
and architecture/UID rather than a growing directory per commit.
API/mobile-only scopes do not transfer Next.js caches. Only successful
main-push workspace jobs save local build snapshots; PRs restore
compatible snapshots. A bounded file lock serializes readers/writers
sharing a tool-cache directory. Interrupted writes invalidate their
identity marker. Cache failures remain advisory and never replace tests.

Each of the five slots is limited to 1 GiB apparent size, and transfers
require a conservative 5 GiB free-space reserve plus source size.
The script reports transferred source size and elapsed copy time. These
limits cover the new build snapshots only, not pnpm stores, Docker layers
or the legacy cache namespace, which are deliberately not deleted.
A cold v2 cache is expected after migration.

The external Turborepo Remote Cache remains deferred until a dedicated
authenticated service, isolated credentials, artifact signing and
read/write authorization, eviction policy, and a hosted-vs-local A/B
measurement are approved. Do not introduce network cache dependencies
into required CI or use a production server as a shared CI cache.
Any future dedicated CI server requires a separate security, capacity and
performance acceptance. The old repository-wide routing switch is retired.

## Actions cache lifecycle (CIO14)

The existing daily maintenance workflow now also reviews Actions build
caches. Manual dispatch defaults to dry-run; the cache-only script can
also be previewed with
`GITHUB_REPOSITORY=sauron9521/ovranto node scripts/actions-cache-maintenance.mjs`.
Apply requires `--apply`; default batch size is 10 (maximum 20).

Only exact retired aggregate build keys on main or closed same-repository
PR merge refs, and redundant main v2/v3 snapshots, are eligible. Closed
PRs and their caches must be inactive for at least one hour. Legacy
main caches must be idle for at least 24 hours and a matching Turbo/Next
replacement pair must have been accessed within two days (matching v2
day or same graph v3 Turbo and v2 Next). V2 keeps the newest two
snapshots per exact graph, Node version and kind; older entries require
seven days of inactivity. V3 Turbo keeps the newest two per exact graph
and Node version; older entries require 24 hours of inactivity. Unknown keys, pnpm stores, other branches,
open PRs and the most recent v2 snapshots are preserved.

The script checks repository identity, complete cache inventory and
current PR state. Before deleting an immutable cache ID it rechecks
eligibility and verifies that no active CI run is reported for its
branch. API failures stop cleanup rather than bypassing safeguards.
Cache retirement is separate from artifact/run retention; neither
changes release evidence or required checks. The GitHub cache API
does not provide atomic compare-and-delete; a new access between the
final check and deletion remains possible and would cause a cold cache.

## CI API Docker build graph (CIO15)

The API Docker job builds the runtime and migration targets together
on GitHub-hosted runners via the CI-only Buildx Bake definition
`infra/docker/ci-api-bake.hcl`. Both targets retain the existing
Dockerfile, exact checkout SHA labels, distinct target labels, and
local image tags. No registry push or external cache is introduced.
The former sequential self-hosted path was retired after CIO24.
Release and publish workflows are unchanged.

Six successful main API Docker jobs (run IDs 47496998937, 47496526669,
47495848471, 47495185143, 47494397416, 47493705061) had median job time
309 seconds, runtime build 56 seconds, migration build 47 seconds,
and full-stack rehearsal 165.5 seconds. Logs for job 145602261426
confirm that the sequential migration build already reused common
build stages but still spent time deploying and exporting its distinct
dependency tree. Bake exposes both targets to a single BuildKit solve
so independent target work can overlap; actual savings remain unmeasured.

CI-only rehearsal logs now include `CI_REHEARSAL_PHASE` JSON records
with phase name and elapsed milliseconds, from Compose validation
through builds, readiness, migration, application/mail, edge, replica,
recovery probes and cleanup. These measurements are diagnostic only;
all existing probes, isolation guards, health gates and image identity
checks remain required. Compare the combined Bake step against the
previous two build steps on comparable main runs, and record the
rehearsal phase distribution before further optimization.

Local validation on the desktop using Buildx 0.39.1 and the default
Docker builder produced both images in 106 seconds with disposable
tags. Both exact-source and target labels, image contents, Node 24
and non-root execution passed. Temporary image tags were removed.
This is not a controlled comparison to hosted timing; the full
rehearsal was not run locally.

## Focused frozen dependency installs (CIO16)

API and browser jobs now install the root workspace (`ovranto`) and
their explicit application/package scopes using pnpm's transitive
`...` selector, with the original frozen lockfile. Root tooling and
workspace development dependencies remain available; the shared setup
action and runner-specific pnpm stores are unchanged. API E2E includes
the API client generator for the OpenAPI contract gate. Real API Web
integration includes Trainer because selected browser tests start its
Next.js server. Full graph tooling, workspace quality, infrastructure
contracts and the then-existing Windows jobs retained full installs. No node_modules cache,
shared database, omitted lockfile verification or release change.

Fresh local Linux checkouts at `470518bd06d84c65f6265a0e535e508e01b6fe9a`,
Node 24.22.3 and pnpm 12.18.0, warm content-addressable store, offline
frozen installs:

| Profile                 | Workspaces | Added packages | node_modules (du -sh) |
| ----------------------- | ---------: | -------------: | --------------------: |
| Full                    |         13 |           1541 |                  1.8G |
| API                     |          4 |            847 |                  767M |
| API + API client        |          5 |            869 |                  781M |
| Athlete                 |          8 |            609 |                  782M |
| Website                 |          5 |            572 |                  689M |
| API + Admin             |          9 |            926 |                  1.2G |
| API + Athlete + Trainer |         10 |            931 |                  1.2G |

Local checks: API generation/build, API E2E typecheck, API client
generator executable and Docker/migration contracts; Athlete lint/typecheck
and browser inventory; Website browser inventory; Admin API build and
both browser inventories; real Web API build, shard inventory, browser
inventory and Trainer typecheck. The real browser inventory used matching
disposable database URLs for configuration validation only (no database
access). Complete E2E/coverage execution remains required in hosted CI.
The local warm-store measurements prove reduced installation footprint,
not a hosted runtime or billed-minute saving. Compare the install steps
on equivalent successful main jobs before extending scope.

## Dependency-free infrastructure contracts (CIO17)

The isolated Infrastructure, Staging and Recovery contract jobs do not
install JavaScript workspace dependencies. Infrastructure uses Bash and
Docker only; Staging and Recovery use a pinned Node 24 setup action with
package-manager caching disabled. Container images still provide their
own pinned tools and dependencies. All 18 original fixture commands,
job routing, fail-closed required gates and isolation checks are retained.
Full graph and application jobs retain their frozen installs.

Six successful main runs (47498844586, 47497887366, 47496998937,
47496526669, 47495848471, 47495185143) provide the following baseline:

| Job            | Median job (s) | Median workspace setup (s) | Median install (s) |
| -------------- | -------------: | -------------------------: | -----------------: |
| Infrastructure |            148 |                         16 |                9.5 |
| Staging        |           77.5 |                       16.5 |                 10 |
| Recovery       |            110 |                         19 |                  9 |

The sum of the six individual setup/install medians is 80 seconds,
not a measured post-change saving. Staging and Recovery still need
Node setup, so only part of that overhead is eliminated. These jobs run
in parallel; reduced runner time need not shorten the critical path.
No change to fixture commands, package lockfiles, Docker images or
deployment procedures is needed. The contract test checks all fixture
commands and imports selected host helpers from a temporary source-only
snapshot without installed packages. Future external dependencies in
these helpers require an explicit review of this policy.

## Hosted versus self-hosted runner benchmark (CIO18, historical)

The original manual benchmark supported a dedicated notebook runner.
The notebook trial is now closed. The current workflow runs on hosted
Ubuntu only, is independent of required CI and release evidence, and
can be dispatched on trusted main:

```bash
gh workflow run ci-runner-benchmark.yml --ref main
```

Each job uses the same exact checkout, Node 24.22.3 and pnpm 12.18.0
(review the benchmark version pins together with toolchain upgrades).
It creates a disposable home and package store, and two fresh source
snapshots from the exact Git commit. Both rounds perform the same
frozen scoped install (root, API, Athlete and Trainer dependency
closure), Prisma generation, API build, API E2E typecheck, Athlete
and Trainer typechecks. The first round starts with an empty store;
the second reuses only the temporary store/home. No existing local
or Actions caches, database, Docker daemon, release artifacts or live
credentials are needed. Each phase has a bounded timeout; the job
is limited to 15 minutes. Temporary data is removed on normal exit
or handled failure; after forced termination inspect scratch space
before rerunning.

Read the JSON in each job summary. Compare like-for-like source SHA,
toolchain, workload and cold/warm phases; record CPU, logical cores,
available parallelism, memory and disk context. The cold round
includes network downloads; the warm round may still perform network
validation. OS page cache, network conditions, CPU contention and
runner queue time are not controlled. For a future dedicated runner evaluation, repeat at least three comparable
measurements; a single pair is diagnostic, not acceptance.
This benchmark does not measure Docker, Windows, browser, database
or full workflow parallelism. Do not extrapolate its timings into a
whole-CI savings claim or change the default runner automatically.

For a desktop-only diagnostic on a fresh checkout, run
`node scripts/ci-runner-benchmark.mjs --local`. Local mode is labeled
`local-desktop`, not a GitHub self-hosted result. On 2026-12-05,
the dedicated runner was initially offline. The later three successful
measurements and owner decision are recorded in
[CIO24 runtime acceptance](../audits/ci-runner-runtime-acceptance-2026-12-05.md).

Desktop diagnostic, exact source
`e74499e6e771cba38486c45460ee4ba7705c1ae0`: Ryzen 7 5700X,
16 logical CPUs, 11.6 GiB memory, 7.5 GiB free memory and 20.6 GiB
free disk at start. One successful cold/warm pair:

| Phase             | Cold store (ms) | Warm store (ms) |
| ----------------- | --------------: | --------------: |
| Install           |           12093 |             808 |
| Prisma generation |            1900 |            1298 |
| API build         |            7407 |            7060 |
| API E2E typecheck |            9993 |            8743 |
| Athlete typecheck |            5826 |            4638 |
| Trainer typecheck |            2958 |            2409 |
| Total             |           40177 |           24956 |

The first attempt stopped at Athlete type generation because the
isolated environment lacked the explicit loopback API origin required
by Next.js. The corrected workload sets both origin aliases to the
same fixture URL used by CI; the successful retry is recorded above.
No application server or database was started.

## Reuse frontend images for full hosted CI (CIO20)

Full GitHub-hosted CI runs build the four frontend images once in
the existing isolated full-stack rehearsal. Before starting its
database or application services, run all four original standalone
frontend smoke scripts against the immutable image IDs of those
freshly built images. The rendered Compose build definitions must
match the same root context and Dockerfiles used by the separate
jobs, without extra build options. Reject missing/duplicate image
IDs, mismatched definitions, changed image tags and any failed smoke.
The existing integration, mail, edge, replica, recovery and other
API Docker checks still run. A separate `frontend-smokes` phase is
recorded in the CI rehearsal timing logs.

The changes job exposes the full-hosted reuse decision; the required
Quality gate verifies it explicitly. When reuse is selected, all four
frontend scopes and API scope must be required, standalone Docker
jobs must be skipped, and API Docker must succeed. Otherwise each
selected standalone Docker job must succeed, and each unselected one
must skip. Missing or inconsistent routing/results fail closed.
Frontend-only and other narrow PRs keep independent Docker jobs;
the former self-hosted full path is retired. Local/default, load
and signed rehearsal modes remain unchanged. No cross-runner image
transfer, cache or registry push is introduced.

CIO19's eight-push transition cohort had standalone job medians of
47, 52, 45 and 46 seconds (Landing, Athlete, Trainer, Admin), with
respective build medians of 37, 39, 35.5 and 35 seconds and smoke
medians of 2, 4, 4 and 4 seconds. This suggests approximately three
runner-minutes of duplicated work per full hosted CI, not a measured
saving. Sequential smoke execution avoids concurrent synthetic
fixtures and adds their runtime to the API Docker critical path.
Evaluate combined runner time and full CI elapsed separately; retain
the independent path if the tradeoff is unacceptable. Compare at
least eight equivalent successful main pushes after this change.

Local validation: built all four frontend images from the reviewed
checkout using a random disposable Compose project (143.244 s), then
ran all four original smoke scripts against their immutable image IDs
(19.363 s). All passed and temporary image tags were removed. This
validates the reuse helper against real Docker images, not the entire
full-stack rehearsal or hosted performance.

## Quality task cache diagnostics and refresh (CIO21)

Analysis of 14 complete successful Quality workspaces job logs across
CIO13/CIO19 and subsequent main pushes found a stale immutable daily
Turbo snapshot. Two requested log downloads did not complete and are
excluded from this log-based comparison. GitHub Actions reported exact
Turbo and Next cache restores even as Turbo reported repeated misses.
Before #1364, run 47496526669 had 6/6 lint hits, 8/8 typecheck hits
and 6/7 build hits. After #1364 (API, Admin and API client changes),
runs 47496998937, 47497887366, 47499815679, 47500618499 and
47501604315 all had 4/6 lint, 2/8 typecheck and 2/7 build hits, with
the same 13 task/hash misses in all five runs. The task cache is
correctly invalidated by application changes; the restored snapshot
never receives the newly computed entries that day.

| Phase                   | Before (#1372) | After #1364 (five-run P50) |
| ----------------------- | -------------: | -------------------------: |
| Lint                    |        0.141 s |                    4.080 s |
| Typecheck               |        0.150 s |                   14.718 s |
| Tests (always uncached) |       43.477 s |                   43.019 s |
| Build                   |        3.936 s |                   88.631 s |

Mobile build is the longest repeated miss; shared API client changes
also invalidate its typecheck and multiple web consumers. Do not
disable tests, remove correct task inputs or narrow release evidence
to improve cache hit rates.

Hosted Turbo now uses a v3 key consisting of the existing OS/architecture,
Node and dependency-graph identity plus a SHA-256 fingerprint of
tracked apps, packages, tooling, assets, scripts trees and root blobs.
The source fingerprint is not a commit SHA and does not include the
docs or workflow directories. It is a conservative snapshot selector,
not a substitute for Turbo's own task input hashes. Restore tries the
exact v3 key, then the same-graph v3 prefix, then the existing v2
Turbo prefix. Next stays on v2 daily keys. The former local persistent
cache path was retired after CIO24.

All existing lint, typecheck, test and build invocations emit Turbo
run summaries. The diagnostic step reports only task IDs, task hashes,
hit/miss/bypass outcomes, command phase elapsed times and cache byte
size. Raw summaries (including environment and input metadata) are
not uploaded or cached. Missing or invalid diagnostic evidence is
advisory for CI and prevents the new hosted Turbo cache save. Only
successful main pushes with a nonexact restore, at least one
cacheable task miss, and a nonempty cache at most 512 MiB may seed
a v3 snapshot. Test bypasses are not cache misses. No PR saves or
remote cache are introduced.

The existing bounded maintenance workflow retains the two newest v3
Turbo snapshots per exact graph and Node version, with a 24-hour
idle grace for older entries. V2 Next and migration fallback retain
their existing seven-day policy. A recent same-graph v3 Turbo and v2
Next pair is valid replacement evidence for retired legacy keys.
There is no strict repository-wide size cap: concurrent source changes
can temporarily increase snapshot count, and the 512 MiB per-snapshot
guard can suppress saves for a large accumulated cache. Observe size,
save/restore durations and hit rates before changing that limit or
adding eviction. No live cache deletion is performed in this change.

Validated actual Turbo 2.11.13 summaries using a disposable two-workspace
fixture: three cold cacheable misses and one uncached test allowed save;
the subsequent warm run reported three hits and one uncached test and
did not request a save. Full monorepo hosted acceptance remains pending;
no measured post-change CI speedup is claimed.

## Refresh API E2E shard weights (CIO22)

Six recent successful full main CI pushes (47504540892, 47502450695,
47501604315, 47500618499, 47499815679, 47498844586; attempt 1)
provide 12 complete successful API E2E shard logs. Each of the
102 current spec files occurs exactly once per paired run, for
612 file timings. The observed assignment matches the previous
deterministic CIO07 model (50 / 52 files).

| Metric                 | Shard 1 P50 | Shard 2 P50 |
| ---------------------- | ----------: | ----------: |
| Job duration           |     184.5 s |       208 s |
| E2E test step duration |     112.5 s |       163 s |

Weights are refreshed using each file's six-observation median
rounded to 100 ms, with a 100 ms minimum. The pooled effective
per-file overhead (test-step elapsed less reported file durations,
divided by file count) is approximately 604 ms, rounded to 600 ms.
The median of the four shard-1-only typecheck, schema diff, OpenAPI
and restore steps is 23 s; median residual common setup is 47 s
versus 45 s on shard 2. The combined modeled shard-1 overhead is
25 s. The default for an unmeasured spec remains 2 s before file
overhead. Both independent PostgreSQL/Redis environments, the greedy
deterministic assignment, preflight and restore checks, the two
shards and required gates are retained.

Using the updated median weights and identical overhead assumptions
for both assignments, the previous distribution models 140.2 /
158.2 s, versus 148.9 / 149.5 s for the new distribution (50 /
52 files, 54 files change assignment). The modeled longest shard
falls 5.5%; modeled imbalance falls from 18.0 to 0.6 s. Common job
setup is excluded from these loads.

Replay the same assignments separately against each paired run's
observed file times, the 600 ms per-file estimate and that run's
actual shard-1-only overhead:

| Main run    | Previous longest (s) | New longest (s) |
| ----------- | -------------------: | --------------: |
| 47498844586 |              139.481 |         137.239 |
| 47499815679 |              163.966 |         165.225 |
| 47500618499 |              171.682 |         152.704 |
| 47501604315 |              173.600 |         154.597 |
| 47502450695 |              151.282 |         148.092 |
| 47504540892 |              159.447 |         154.926 |
| P50         |             161.7065 |        153.6505 |

Five of six replays improve; the other regresses 0.8%.
These are in-sample modeled loads, not independent runtime
validation. Actual timings depend on runner contention, ordering,
database state and test-specific overhead; only subsequent hosted
runs can establish a real improvement. No third shard or shared
mutable database is introduced.

## Linux-first regular CI (CIO23)

OVRANTO development and server CI are Linux-first. Remove the redundant
Windows pre-push job and its selector output. The required Linux
tooling-contracts job already runs the full pre-push contract suite,
including simulated Windows argument handling and injection guards.
Keep the Windows-safe implementation and tests; only execution on a
real Windows runner is retired.

The required Mobile iOS Dev / Linux Metro job replaces Windows Metro.
Its mobile scope, dev=true iOS JavaScript bundle smoke, timeout and
fail-closed Quality gate semantics remain unchanged. Run it on a fresh
GitHub-hosted Ubuntu runner rather than sharing a fixed Metro port on
a self-hosted machine. Install the root and mobile transitive dependency
closure with a frozen lockfile. The hoisted linker remains unchanged.
Linux Metro smoke does not certify actual Windows HMR, iOS native builds,
simulators, signing or installed-device upgrades. Native iOS builds
still require macOS/Xcode (or a suitable managed build service).

On the local Linux PC, the clean scoped frozen offline install passed
and the original Metro smoke successfully bundled 1453 modules in
5705 ms (6528293 characters). This confirms Linux dev bundling, not
hosted elapsed-time savings. Keep all three protected check names,
full/affected selection rules (except retired Windows output), security,
release and database gates. No Windows OS, source compatibility or
historical evidence is deleted. If Windows becomes a supported
development target again, restore dedicated compatibility checks
with explicit acceptance criteria.

### Proposed isolated linker compatibility exception

The linker candidate adds a separate, narrowly triggered Windows Metro
workflow for linker changes only. This is diagnostic migration evidence,
not a restoration of ordinary Windows CI or a protected-check rename.
Require a successful Windows result before owner acceptance of the linker
change; retain the required Linux Metro and all existing gates. A passing
JavaScript bundle does not establish native release readiness.

## Notebook CI retirement and staging role (CIO24 owner decision)

Owner decision, 2026-12-05: the notebook is not a CI runner. It is an
on-demand test server and Staging host for signed-release rehearsals,
database migration/restore checks, and isolated load tests. Production
readiness and live Staging acceptance remain separate gates. Do not
install a GitHub Actions runner on that host or execute PR jobs alongside
Staging data, credentials or Docker services.

Regular CI and Web Integration use explicit GitHub-hosted Ubuntu labels.
The repository routing variable, dedicated pilot workflow, persistent
self-hosted cache script and sequential API build fallback are retired.
Full CI always uses the shared API Docker rehearsal frontend smoke path.
Narrow frontend PRs retain their standalone builds. Hosted caches,
all existing required checks, release validation and local rehearsal
commands remain in place. The benchmark retains hosted and explicit
local diagnostic execution, not a self-hosted Actions route.

On the notebook, the idle runner registration (ID 21) was removed from
GitHub; its guest service and the CI-only VM autostart were disabled
and stopped. The VM disk and historical benchmark evidence were retained
for deliberate offline archival or cleanup, not deleted. No Staging
containers, data, domain routing or deployment credentials were changed.
Future self-hosted CI requires a separate dedicated host, explicit owner
approval and fresh capacity, isolation and availability evidence. The
notebook is not a candidate.

### Disposable image acquisition retries

The 2026-12-11 main CI run [48865059967](https://github.com/sauron9521/ovranto/actions/runs/48865059967)
failed across three attempts, with explicit Docker Hub token endpoint HTTP
500/504 errors in disposable Docker and recovery fixtures. Staging stateful
fixture failures suppressed the underlying exception; their exact cause was
not proven. The recovery, archive and staging dependency acquisition paths
use a fixture-only helper that retries the original digest for recognized
transient network errors, at most three retries (2, 5 and 10 seconds between
attempts). Other failures and exhausted retries remain fatal. Recovery
scripts reuse an existing exact digest where available and prevent implicit
pulls in their directly controlled container runs. The stateful fixture
reports a fixed phase label without dumping raw errors or generated secrets.

No workflow gate, fixture assertion, digest, release/production pull policy
or deployment authority changes. The helper does not retry container runs,
builds or recovery assertions. Live Docker Hub availability and complete
fixture execution still require CI confirmation. If registry failures
persist beyond the bounded retries, diagnose infrastructure rather than
bypass the gate.
