# AUTHZ09.5 — Performance and rollout acceptance plan

Refs [#1608](https://github.com/sauron9521/ovranto/issues/1608). Status: **NO-GO for cutover**. This document is a test and operational plan, not measured performance evidence or permission to deploy.

## Evidence at the review point

Reviewed main: `bb170d15f557975da036cd2febeac60f41fe3532`. PR #1708 was merged after successful [CI](https://github.com/sauron9521/ovranto/actions/runs/49124052324) and [Web / Integration E2E](https://github.com/sauron9521/ovranto/actions/runs/49124052271) at its PR head. These runs are not performance or live staging receipts.

The [migration inventory](authorization-migration-inventory.md) records AUTHZ09.1–4o. At the reviewed main, the structural test in `apps/api/src/authorization-execution-inventory.spec.ts` reconciles 282 OpenAPI operations plus the internal metrics route; its 143 handlers comprise 6 local-guard, 8 admin, 73 ordinary-strict, 33 ordinary-owner, 4 ordinary-actor, 4 optional and 15 public declarations. This is declaration coverage, not exhaustive behavioral coverage. The vendor global guard is disabled. The declaration rehearsal gate is test-only and does not evaluate feature policies itself. BR51 adds three Admin deferred declarations and six OpenAPI operations; see the updated [route evidence ledger](authorization-evidence-ledger.md).

| Area                       | Existing evidence                                                     | Remaining work                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| HTTP declaration inventory | All live operations structurally reconciled                           | Verify actual registered composition at candidate SHA                                                                           |
| Ordinary resource policies | Representative workout, profile, Trainer and Inbox parity             | Explicit mapping of remaining exercise, measurement, template, relationship, assignment and account mutations to existing tests |
| Admin                      | Legacy operator allowlist, real challenge-v1 TOTP and realm isolation | Keep membership-v2, step-up and cross-account changes on their separately approved paths                                        |
| Public and operational     | Public health and optional catalog samples                            | Login, recovery, throttling, internal metrics and health contract review                                                        |
| Worker                     | Independent composition                                               | Delegated-action reauthorization evidence where applicable; no coupled rollout                                                  |
| Performance                | Existing generic API profiles                                         | AUTHZ-specific paired observations                                                                                              |
| Operations                 | Existing staging and signed rollback runbooks                         | Actual execution receipts at pinned release identities                                                                          |

## AUTHZ09.5a — Paired performance harness

Implementation: test source in `apps/api/test/integration/auth/authorization-performance.integration.e2e-spec.ts`; three matched local runs have passed; owner review remains **pending**. The suite uses actual AppModule, ordinary authentication and existing policies. Compare baseline and a test-only declaration rehearsal. The vendor global guard stays false in both. Do not compare the rehearsal against a hypothetical enabled vendor guard or claim the result measures the entire migration from its pre-adoption revision.

Use disposable loopback PostgreSQL with the existing `useTestDatabase()` guard, isolated synthetic accounts, current schema, identical runtime configuration and fixture data, and no production credentials. Use the same account capabilities and valid cookie/bearer credentials in both modes. Separate setup/cleanup from measurement. Warm the application and database pools. Alternate A/B then B/A within each scenario, serially, without concurrent mutation or background activity in the measured request. Exclude two warmups; collect 25 samples per scenario and mode. Repeat three independent runs for review; these small samples are diagnostic rather than a production SLO.

| Scenario                                 | Credential                 | Expected status |
| ---------------------------------------- | -------------------------- | --------------- |
| GET /health/live                         | Guest                      | 200             |
| GET /users/me                            | Athlete cookie             | 200             |
| GET /v1/users/me                         | Athlete bearer             | 200             |
| GET /v1/workouts?view=summary&limit=20   | Athlete bearer             | 200             |
| GET /training-programs?limit=20          | Approved Trainer bearer    | 200             |
| GET /v1/notifications/unread-count       | Athlete cookie             | 200             |
| GET /auth/admin-session                  | Admin cookie               | 200             |
| GET /v1/admin/notifications/unread-count | Authorized operator cookie | 200             |
| GET /users/me                            | Guest                      | 401             |
| GET /v1/auth/admin-session               | Ordinary bearer            | 401             |

Reuse the real request-scoped counters emitted by `RequestContextMiddleware` and `RequestTimedPrismaPg`; correlate transiently using the server request ID. These count completed driver query/execute calls (including transaction control visible to the adapter), **not necessarily individual SQL statements**. Do not substitute process-global query events as request attribution. If exact Prisma event counts are needed, run a separate serial test with an explicitly instrumented client as in [performance-baseline.md](performance-baseline.md) and label the different methodology.

Record min/p50/p95/max of full HTTP elapsed milliseconds, adapter calls and cumulative adapter time, status, count of errors, Node/PostgreSQL versions, fixture recipe, commit SHA and host class. The report contains numeric summaries and fixed scenario labels only; no SQL, bind values, credentials, request IDs, email addresses or response bodies. Verify actual status and response equivalence in memory, normalizing only dynamic request IDs/timestamps on errors. Keep latency informational on shared CI, not a noisy absolute gate.

Proposed review criteria, requiring owner approval:

- Zero unexpected response/status differences, zero unexpected 5xx, no missing policy or duplicated policy execution.
- No increase in warmed p50/p95 adapter-call count on any matched scenario; explain any session-maintenance or transaction-control outlier, rerun with equivalent fixture state. Do not relax a security check to improve a metric.
- Investigate any repeatable p95 HTTP regression greater than both 10% and 2 ms across three matched local runs. This is a proposed diagnostic threshold, not an approved production SLO.
- Extend to representative populated fixtures and matched negative/mutation cases separately, and use the established load profile to assess concurrency. Never replay a successful non-idempotent mutation just to measure parity.

### Collect and review reports

From the monorepo root, with the usual migrated disposable loopback test PostgreSQL and test Redis configuration:

```sh
AUTHZ_PERF_REPORT=1 pnpm --filter @ovranto/api exec vitest run --config ./vitest.config.e2e.ts test/integration/auth/authorization-performance.integration.e2e-spec.ts
```

The existing CI profile flag also emits one `AUTHZ_PERF_REPORT` JSON summary. The test registers the candidate only in one of two test-created AppModule instances; both keep the production adapter and local authorization. Two warmups and 25 recorded samples per mode across ten scenarios yield 540 requests per invocation, with alternating order. The fixture has three synthetic accounts, an approved Trainer profile and empty owned lists/inboxes; it does not represent a populated production workload. The throttler is replaced only in this isolated test to avoid rate-limit distortion. Each pair asserts response equality and the expected fixture projection; warmed p50/p95 database-call counts must match. Latency is diagnostic. The report records PostgreSQL version, Node version, host class and CI workflow SHA when available. Record the exact source SHA and host specification separately for local runs. The request-scoped adapter calls may include session maintenance and transaction control; they are not raw SQL statement counts.

### First CI receipt (2026-12-13)

PR #1710 head `7eb59135693b9c8fe6273365ecbece74e859aed1`, workflow merge SHA `b02dcfd40a18a8c3a79a0cfe73caa03e29eecac9`, [CI run 49126655283](https://github.com/sauron9521/ovranto/actions/runs/49126655283), PostgreSQL E2E shard 2. Node 24.22.3, PostgreSQL 17.12, CI host class. Both CI and Web / Integration E2E passed. Merged main: `6707a5686fc4dfb79f3ac393ed9ceb6ef725fcf3`.

One invocation: 540 requests including 40 warmups, zero unexpected responses, and identical p50/p95 adapter-call counts for all ten scenarios. Rounded observed p95 (milliseconds), not an SLO:

| Scenario          | Baseline p95 ms | Rehearsal p95 ms | Adapter calls p50/p95 (both modes) |
| ----------------- | --------------: | ---------------: | ---------------------------------: |
| health            |            2.30 |             2.05 |                                  0 |
| profile-cookie    |            5.19 |             5.13 |                                  4 |
| profile-bearer-v1 |            3.48 |             3.88 |                                  3 |
| workouts-v1       |            5.98 |             6.11 |                                  6 |
| trainer-programs  |            7.22 |             6.03 |                                  7 |
| inbox-v1          |           40.78 |            41.98 |                                  3 |
| admin-session     |            3.69 |             3.78 |                                  2 |
| admin-inbox-v1    |            9.27 |             9.20 |                                  5 |
| guest-denial      |            1.01 |             1.01 |                                  0 |
| realm-denial      |            1.30 |             1.43 |                                  0 |

No scenario crossed both proposed diagnostic thresholds in this run. Inbox warrants independent profiling because its cumulative adapter time dominates HTTP latency in both modes. This does not identify the responsible SQL statement or prove a regression. Do not pool different source SHAs or treat rerendered copies of this report as independent samples.

### Three-receipt review

Save the JSON object following each `AUTHZ_PERF_REPORT` marker inside a separate capture envelope containing `sourceSha` (full actual source commit), `environmentKey` (matching documented host and runtime configuration), `runId` (unique verified run/attempt identifier), and `report` (the complete JSON object). Use three independently executed captures with the same source, fixture, Node and PostgreSQL versions, host class and environment key. For CI, the workflow SHA must also match. Local and CI observations cannot be pooled.

```sh
node scripts/authorization-performance-review.mjs /tmp/authz-run-1.json /tmp/authz-run-2.json /tmp/authz-run-3.json
```

The reviewer rejects incomplete, duplicated or mismatched identities, malformed percentiles, wrong status, nonzero unexpected responses and missing authenticated DB evidence. It flags any p50/p95 adapter-call mismatch and latency increases exceeding both 10% and 2 ms in all three matched runs. It emits only fixed scenario labels and numeric/boolean results; the command exits nonzero on invalid evidence or flagged diagnostics. This is a manual review aid, not a new hosted latency gate. Receipt labels alone cannot attest independent execution or host equivalence; verify original logs and source/configuration separately. Even a clean result retains cutover HOLD. Three matched reports, populated workload, policy coverage, multi-instance and staging remain open.

## AUTHZ09.5b — Staging rehearsal and rollback

Read [staging-live-smoke.md](../operations/staging-live-smoke.md), [staging-ghcr-monorepo.md](../operations/staging-ghcr-monorepo.md), [staging-two-release-rollback.md](../operations/staging-two-release-rollback.md) and [production-observability.md](../operations/production-observability.md).

1. Record current main CI, separate staging identity, signed runtime and migration digests, database/Redis isolation, secret separation and backup/restore receipt. Require owner-approved rehearsal candidate; this plan does not enable the gate in a release.
2. Establish baseline with existing staging runtime and synthetic fixtures. Health smoke alone is not authorization evidence.
3. Use an isolated candidate build only after a reviewed change explicitly selects the intended declaration gate. Verify authentication-before-authorization ordering, unchanged local execution, public/optional behavior, ordinary and Admin realm separation and error/cache contracts. Run the negative matrix and representative writes with fresh fixtures. Never add a permissive fallback.
4. Verify revocation across at least two independently running API instances against the same isolated staging PostgreSQL and Redis: ordinary logout/revocation, current Trainer capability withdrawal, Admin permission withdrawal and dedicated session revocation. Record which authority source is shared; configuration allowlist changes require coordinated configuration on both instances, not an invented distributed grant service.
5. Capture matched request/DB metrics and sanitized audit records, health, error rate, readiness and rate-limit observations. Use actual observed SLO criteria already defined in the operations documents. Do not infer a performance win from green CI.
6. Stop the rehearsal on any authorization escalation, data leak, unexpected 401/403, repeated policy execution, significant measured regression or inconsistent revocation. Preserve sanitized evidence and isolate the candidate; do not change permissions to force a pass.
7. Rehearse runtime-only rollback to the previous signed immutable digest using the existing two-release workflow. No reverse Prisma migration, destructive reset, production restore or mutable tag. Verify health, old-session compatibility, representative denied/allowed requests and unchanged synthetic data after rollback. Without two signed releases and an actual successful rollback receipt, this gate is not satisfied.

### Shared-store cross-instance integration rehearsal

The suite `apps/api/test/integration/auth/authorization-cross-instance.integration.e2e-spec.ts` exercises two separately initialized real AppModule instances in the same test process, with distinct Prisma and SessionService providers, shared disposable loopback PostgreSQL and configured test Redis. The second app adds only the unregistered declaration guard; the vendor global guard stays disabled. It tests both directions and URI versions:

- Ordinary HTTP sign-out-everywhere removes both previously usable session cookies and invalidates the refresh family across both applications, while another user's session survives. An already issued short-lived stateless access JWT remains valid until its TTL; the test does not assert an immediate JWT blacklist that does not exist.
- Current Trainer approval is withdrawn through the first Prisma connection and restored through the second. Both applications must observe the committed change with unchanged cookie/bearer credentials; ordinary account access remains valid. This is shared-store visibility, not an Admin review transaction test.
- Explicitly change the operator allowlist on both instances: Admin Inbox denies the withdrawn operator while console eligibility and another operator remain intact. Restore configuration, revoke all caller Admin sessions through real HTTP, and verify both applications deny both stale credentials while ordinary credentials and another Admin survive.

This test configures loopback Redis and does not reset its state, but throttling is overridden to avoid unrelated rate-limit distortion. It is **not** proof of cross-process isolation, distributed config propagation, Redis outage/failover, concurrent transaction races, live VPS rollout or signed rollback. Separate process/host staging evidence remains mandatory. Run with the existing test DB/Redis environment:

```sh
pnpm --filter @ovranto/api exec vitest run --config ./vitest.config.e2e.ts test/integration/auth/authorization-cross-instance.integration.e2e-spec.ts
```

### Separate-process HTTP rehearsal (opt-in)

The same-process suite was accepted at PR #1712 ([CI](https://github.com/sauron9521/ovranto/actions/runs/49128661075), [Web / Integration E2E](https://github.com/sauron9521/ovranto/actions/runs/49128661067)). The additional `authorization-process.integration.e2e-spec.ts` suite runs the baseline in the test process and a separately started, compiled AppModule with the declaration guard in a distinct child PID, both listening on ephemeral loopback ports. Real HTTP requests cross the process boundary. The child starts with an explicitly supplied test environment in an empty temporary directory, receives no production configuration or credentials, disables dispatch/email/retention and is stopped by the test owner. Both apps retain real PostgreSQL-backed session, token and feature policy execution. Redis is configured; this is not Redis failover or distributed cache invalidation evidence.

From a clean checkout at the exact candidate SHA, generate Prisma, prepare the usual migrated disposable loopback test database and Redis, build the API, then explicitly run:

```sh
pnpm --filter @ovranto/api build
AUTHZ_PROCESS_REHEARSAL=1 pnpm --filter @ovranto/api exec vitest run --config ./vitest.config.e2e.ts test/integration/auth/authorization-process.integration.e2e-spec.ts
```

Require all three tests and teardown to pass. The scenarios cover ordinary logout through the child, immediate session/refresh-family denial from both processes (with the documented access-JWT TTL), Trainer capability withdrawal in the parent DB connection, and Admin-only session revocation through the baseline. They do not establish live configuration propagation, distributed load, signed candidate identity or rollback. Use original run output and the exact clean build SHA as evidence; the ordinary hosted E2E run skips this opt-in suite, so green CI alone does not satisfy this gate. No staging or production deployment is authorized by this test.

### Local execution receipt — 2026-12-13

Source: clean main `9e3a07ee63cc32c0137c01208ccd401c0b6bc1b2`, after PR #1714. Its final head `dfcf8151a528cdf426eeb1017d19c56abef35f40` passed [CI](https://github.com/sauron9521/ovranto/actions/runs/49130175844) and [Web / Integration E2E](https://github.com/sauron9521/ovranto/actions/runs/49130175918). Ordinary CI did not execute the opt-in process suite. The following results are independent local observations, not CI or live VPS receipts.

Environment: owner desktop, AMD Ryzen 7 5700X (8 cores / 16 logical CPUs), 11 GiB visible RAM, Node v24.22.3, pnpm 12.18.0, Docker 29.10.1, PostgreSQL 17.12, Redis 7 image. Disposable loopback stores were newly started for each rehearsal phase, schema migrated from the pinned source, then removed by the invocation's own cleanup. Existing staging resources were not modified. Store image identities observed locally:

- PostgreSQL: `postgres@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32`.
- Redis: `redis@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe`.

**Separate-process execution:** locked offline workspace installation (including Admin browser test dependencies), Prisma generation, API E2E typecheck, API build, disposable migration and all three opt-in tests passed. Vitest reported 3/3 tests and successful teardown (5.72 s total). Ordinary logout through the child, Trainer capability withdrawal and baseline Admin-only revocation were verified against both processes. This was a single-host test; no signed deployment, inter-host network or Redis failover was rehearsed.

**Matched performance review:** three separate Vitest invocations against the same newly migrated performance fixture environment, fresh synthetic accounts per invocation, two warmups and 25 recorded samples per scenario and mode. Total 1,620 requests, including 120 warmups; 1,500 measured. All three suites passed, with zero unexpected responses, identical warmed p50/p95 adapter-call counts for each scenario, and no scenario with p95 growth exceeding both proposed thresholds in all three runs. The existing reviewer returned captureCount=3, databaseParity=true, investigateLatency=false, cutover=HOLD. This is diagnostic minimal-fixture evidence only.

P95 values below are baseline → rehearsal, rounded to two decimals. The reviewer used unrounded values.

| Scenario          | Run 1 p95, ms | Run 2 p95, ms | Run 3 p95, ms | DB parity |
| ----------------- | ------------: | ------------: | ------------: | --------- |
| health            |   1.40 → 1.32 |   1.44 → 1.39 |   1.28 → 1.35 | PASS      |
| profile-cookie    |   4.53 → 4.48 |   3.65 → 3.64 |   4.63 → 4.73 | PASS      |
| profile-bearer-v1 |   3.15 → 3.19 |   2.69 → 2.77 |   2.34 → 2.54 | PASS      |
| workouts-v1       |   5.41 → 5.69 |   5.03 → 4.70 |   5.14 → 5.02 | PASS      |
| trainer-programs  |   7.46 → 8.71 |   6.47 → 5.37 |   6.66 → 5.77 | PASS      |
| inbox-v1          | 33.17 → 34.08 | 34.30 → 35.92 | 33.02 → 34.27 | PASS      |
| admin-session     |   3.52 → 3.82 |   2.22 → 2.32 |   1.98 → 2.33 | PASS      |
| admin-inbox-v1    |   7.50 → 7.01 |   6.93 → 7.33 |   7.52 → 6.99 | PASS      |
| guest-denial      |   0.81 → 0.83 |   0.75 → 0.78 |   0.81 → 0.86 | PASS      |
| realm-denial      |   0.88 → 0.80 |   0.67 → 0.71 |   0.98 → 0.87 | PASS      |

The largest absolute p95 increase observed across these runs was approximately 1.62 ms on the Inbox scenario (run 2). Its baseline latency is already higher than other scenarios; populated fixtures, SQL attribution and load/concurrency profiling remain separate work. Do not infer production SLO compliance or approve the proposed diagnostic thresholds solely from this receipt.

Original local files retained under the task-owned directory `/tmp/ovranto-authz095-execute.0ui5h7/` (not durable GitHub artifacts). These SHA-256 values identify the files at review time; they are not independent signatures or remote attestations.

- `perf-run-1.json`: `1d5cb488021a592fa848b0603eb3aea90be0f183b04ebd78a6977da29aeb4528`
- `perf-run-2.json`: `f8dc266ac9c49bef44a24a32e57697447676e8241e6416c20d90a49418955ff7`
- `perf-run-3.json`: `aef996aa0a89aee6d461a886f46389218bd74a186719a3efaad29ccac3048fda`
- `perf-review.json`: `c3f5d91b55a59493a15680f88159cd20404bccd8e737ae6f9603223d3bd06623`
- `rehearsal.log`: `cbe11bee7fdbb44adb3ea98f2fb2a67e7e531c6b3ab000e183de2a07b3ecfe3e`

The earlier hosted performance receipt is not pooled with these local captures. Record the owner decision separately; no automatic cutover or issue closure follows.

### Residual behavioral coverage — resource slice

At main `01b73b65b31fb5f0d6b207af026d45ad29b05c24`, the 143-handler structural inventory remains a different assertion from behavioral evidence. The new `authorization-residual-resources.integration.e2e-spec.ts` runs real AppModule in baseline and declaration rehearsal modes, checking existing policies execute once with projected authenticated identity. Deterministic reads and noncommitting denials use the existing interceptor differential helper; successful mutations run once with persisted-state assertions.

| Scope                                                     | Existing regression source under apps/api/test                                                                                                                                                                                                                                                                                                                                                      | Residual rehearsal                                                                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Body measurement create/read/statistics/update/delete     | e2e/body-measurements/body-measurements.e2e-spec.ts                                                                                                                                                                                                                                                                                                                                                 | Added owner/foreign isolation, validation precedence, write and delete, private statistics                          |
| Exercise create/update/archive and optional detail        | e2e/exercises/exercises.e2e-spec.ts; integration/exercises/exercise-create-revocation.integration.e2e-spec.ts; integration/exercises/exercise-management-revocation.integration.e2e-spec.ts                                                                                                                                                                                                         | Added protected field rejection, private/absent resource denial, owned writes, current Trainer scope and revocation |
| Exercise access grants and athlete copies                 | integration/exercises/exercise-trainer-access.integration.e2e-spec.ts; e2e/trainer-athletes/trainer-athlete-exercise-copy.e2e-spec.ts                                                                                                                                                                                                                                                               | Dual-mode trainer access and exercise-copy suites executed; selected differential review remains                    |
| Template folders, templates, sharing and application      | integration/workout-templates/template-folders.integration.e2e-spec.ts; workout-templates.integration.e2e-spec.ts; template-shares.integration.e2e-spec.ts; shared-template-application.integration.e2e-spec.ts                                                                                                                                                                                     | Both modes: 14 scenarios each; selected denial/read differential locally passed                                     |
| Trainer relationship lifecycle and assignment transitions | e2e/trainer-athletes/trainer-athletes.e2e-spec.ts; e2e/trainer-athletes/trainer-athlete-exercise-copy.e2e-spec.ts; e2e/training-programs/published-versions.e2e-spec.ts; integration/training-programs/training-program-assignment-state.integration.e2e-spec.ts                                                                                                                                    | Both modes: 54 scenarios each; selected noncommitting relationship and assignment denials compared                  |
| Account, public auth and operations                       | e2e/users/users.e2e-spec.ts; account-deletion-mfa.e2e-spec.ts; integration/auth/auth-session-management.integration.e2e-spec.ts; auth-token-flow.integration.e2e-spec.ts; auth-email-verification.integration.e2e-spec.ts; auth-password-reset.integration.e2e-spec.ts; auth-no-store.integration.e2e-spec.ts; auth.integration.e2e-spec.ts; e2e/infra/health.e2e-spec.ts; http-metrics.e2e-spec.ts | Both modes: 89 scenarios each; selected session and no-store error differential locally passed                      |

The table is a partial source map, not proof of all method/path behavior. In the new resource slice, local locked workspace install, Prisma generation, complete E2E typecheck and a fresh isolated PostgreSQL 17 migration succeeded. All four new test cases passed (two cases in each mode). No production routes or guard registrations changed. Retain the remaining coverage and staging gates.

### Template library and sharing rehearsal

At main `61f2c28bb5583c741c0a1c4698c1e043ffd0aef6` (after #1717), extend the existing four HTTP/PostgreSQL suites for folders, templates, share metadata and shared-template application to execute all 14 scenarios in each of the two declaration modes. The production vendor global guard remains disabled. Both test modes override throttling to avoid rate-budget interference from the additional paired requests; rate-limiter behavior remains covered by its dedicated suites.

Compare selected deterministic reads and noncommitting denials across the vendor interceptor boundary and both neutral/v1 URI forms: foreign folder and template access, edits, archive and clone; forged share recipient and unauthorized grant; foreign versus recipient prescription reads. Verify denied writes preserve the original folder/template and create no unauthorized receipt or clone. Existing scenarios retain their real transaction, revision, reordering, concurrent keyed application, revocation, capability and historical workout assertions. Successful mutations are executed on fresh mode-specific fixtures, not replayed as differential controls.

Local evidence: locked dependency install, Prisma generation, full API E2E typecheck, fresh loopback PostgreSQL 17 migration, and all 28 cases passed (6 folder, 6 template, 8 sharing, 8 application). The focused invocation took 38.58 seconds. This is not exhaustive interceptor differential testing of every template route, nor a staging receipt. No production registration, contract or data model changed.

### Relationship lifecycle and program assignment rehearsal

At main `483ebf1f7f3c5c5f074371394ddd5b9f980f4a11` (after #1718), extend three existing HTTP/PostgreSQL suites to run in baseline and declaration rehearsal on separate synthetic fixtures. Preserve the invitation lifecycle, current capabilities, participant privacy, dashboard scope, termination and exercise-copy transactions, concurrent winner and rollback assertions, version publication, assignment creation, completion and cancellation. Retain existing test-only throttler overrides.

Compare noncommitting outsider relationship transitions and assignment read/completion denials with and without the vendor interceptor in both neutral and v1 URI forms. Confirm denied requests leave the target persisted row unchanged. Successful mutations are not replayed as interceptor controls.

Local evidence: frozen-lockfile dependency installation, Prisma generation, full API E2E typecheck, fresh loopback PostgreSQL 17 migrations and catalog seed, followed by 108/108 passing HTTP E2E cases (82 relationship, 6 exercise copy, 20 published versions and assignment lifecycle). Focused invocation duration: 54.96 seconds. The first container readiness attempt stopped before migrations; a fresh container using TCP readiness passed. Existing pg concurrent-query deprecation warnings were observed; intentional rollback failure injection produced expected API error logs. These are not new production failures or exhaustive differential coverage of every assignment route. No production registration, contract, persisted schema or staging configuration changed.

### Account, authentication and operational rehearsal

At main `3bf18d55914963e67ae3c717857fb1baa66a887e` (after #1719), execute ten existing AppModule HTTP/PostgreSQL suites in baseline and declaration rehearsal. Preserve independent fixture lifecycles and existing provider overrides, including existing mail delivery test doubles and throttling behavior. The public auth endpoints retain their original credential, token and quota contracts; operational probes remain public, and internal metrics retain their separate token gate.

The suites exercise current account profile and preferences, managed/public avatars, account-deletion intake and staged MFA denial, registration and login, session ownership and cross-instance revocation, refresh-family rotation and replay protection, email verification and password-reset purpose/owner isolation, concurrent token consumption, authentication no-store and request correlation, health and metrics. Compare selected foreign session deletion denials and malformed/unauthenticated auth requests across the interceptor boundary and both URI forms. Do not replay successful credential or account mutations as differential controls.

Local evidence: frozen-lockfile installation, Prisma generation, full API E2E typecheck, fresh loopback PostgreSQL 17 migration, and 178/178 passing HTTP E2E cases across ten suites (89 per mode). Focused invocation duration: 83.19 seconds. This uses the existing authentication-store behavior, test doubles and local single-instance throttler backend, not live email, Redis failure-mode or staging evidence. The final route-by-route coverage reconciliation and signed staging/rollback evidence remain pending. Production composition and the global guard remain unchanged.

### Final route evidence reconciliation — initial ledger

At main `cec064599af7423b99460c5d58e1fe7369009bca` (after #1720), extend Exercise Trainer Access, Workout Analytics, Trainer Applications and Workout From Template HTTP suites to run in both baseline and declaration rehearsal. Local frozen-lockfile installation, Prisma generation, E2E typecheck, disposable PostgreSQL 17 migration and catalog seed passed. All 76 cases passed across four suites (38 per mode; 31.56 seconds). Existing guard/provider overrides remain unchanged.

The [route evidence ledger](authorization-evidence-ledger.md) reconciles every checked-in OpenAPI method/path and the excluded metrics route, with source groups and explicit evidence limitations. The contract completeness check does not establish exhaustive behavioral coverage. Targeted remaining baseline-reference and selected-rehearsal reviews, signed staging and rollback remain open. Global guard activation remains HOLD.

### Remaining baseline-reference routes

At main `22075d0f18cb30e4eecab3b932b40c954cb2fbb6` (after #1721), run the Admin users suite in both existing declaration modes, retaining its real login/sign-out, origin, cookie purpose, event, MFA and ordinary-session isolation assertions. Extend the existing published program lifecycle tests in both modes and URI forms with workout duplication and creation from an assigned program. Compare noncommitting guest, foreign actor and validation failures across the interceptor boundary. Verify no denied writes, fresh copied exercise/set identities, duplicate destination conflict, published prescription snapshot and idempotent workout replay across aliases. Successful mutations are executed on independent fixtures; idempotent replay is explicitly tested, not an interceptor control.

Local evidence: frozen-lockfile installation, Prisma generation, complete API E2E typecheck, fresh loopback PostgreSQL 17 migration and catalog seed, 108/108 HTTP E2E tests (88 Admin, 20 published versions/program lifecycle, 54 per mode), 46.44 seconds. Existing pg concurrent-query deprecation warning observed. All four baseline-reference rows now have targeted dual-mode evidence; the ledger still has selected-rehearsal groups requiring per-route review. No staging or production configuration changed, no exhaustive behavioral parity or global guard cutover approval is implied.

### Selected route review and staging candidate preparation

At main `cf158ac1792acf270ca504e0dc8ab008b398c6d6` (after #1722), extend the existing exercise catalog and ordinary Inbox suites to execute in both declaration modes, preserving existing test-only provider overrides and fixture isolation. Local frozen-lockfile install, Prisma generation, full API E2E typecheck, fresh loopback PostgreSQL 17 migrations and catalog seed passed. All 72 HTTP cases passed (52 exercise, 20 Inbox; 36 per mode; 24.82 seconds). These suites cover optional catalog/taxonomy, current Trainer scope, archived references, private Inbox reads and pagination, recipient visibility, lifecycle dispatch and read mutations. The earlier dual-mode Trainer–Athlete suite also asserts dashboard overview and client progress for owner, foreign, guest and revoked actors. Reconcile those 14 ledger rows as dual-suite evidence; this remains a source mapping, not exhaustive individual route differential proof.

#### Candidate design gate (not a deployed candidate)

The current `main.ts` does not register AuthorizationDeclarationGuard. Existing signed release and staging workflows exercise the normal runtime; a green ordinary staging smoke is not declaration rehearsal evidence. Do not enable a configuration flag or alter the default production entrypoint as part of this review. Prepare a separately reviewed, explicitly isolated candidate entrypoint/build with the structural declaration guard only, preserving the existing real feature policies and authentication/guard order. Keep the vendor global guard disabled. Require an auditable distinction between the normal signed runtime and candidate identity, and fail closed if the candidate is not explicitly authorized for the isolated rehearsal. No production configuration switch, public exposure, dormant Admin authority or Worker handover is authorized.

Before candidate publication or execution:

1. Reconcile selected route evidence, exact current main CI, independent Admin/Worker prerequisites, and any concurrent release/recovery changes. Record unresolved security/scan findings rather than overriding gates.
2. Review the candidate source diff, entrypoint isolation, startup and teardown, no production selection path, unchanged canonical OpenAPI, and both positive and negative HTTP behavior. Obtain owner approval of the exact SHA and scope before building the signed candidate.
3. Use existing [signed release/staging](../operations/staging-ghcr-monorepo.md) and [two-release rollback](../operations/staging-two-release-rollback.md) verification requirements; if their current image/entrypoint contracts cannot distinguish the candidate, first review a bounded adaptation rather than reusing a receipt. Record distinct immutable runtime/migration digests, exact source and signing provenance, scan results and successful required CI. No invented digests or mutable tags.
4. Independently verify private staging isolation, restored backup evidence, resource limits and nonproduction DB/Redis/mail configuration. Coordinate with the staging owner; do not deploy, change Contabo services or touch production data from this PR.
5. Use the ordered AUTHZ09.5b matrix above, including distinct API processes, current capabilities, denied mutations, scoped reads, request/DB metrics and signed runtime-only rollback. Retain local and hosted evidence separately. Stop on drift or missing prerequisites.

The candidate design was pending implementation at this review point; see the later isolated local candidate executable receipt. No image has been built, signed or deployed by this slice. Staging and cutover remain HOLD.

### Body measurements and notification settings — dual-mode regression

Base: `a16916d7ec3bdc6f272c1c924f66593876a5aa92`. Extend the existing body-measurements and notification-settings HTTP/PostgreSQL suites in both baseline and declaration rehearsal modes, with distinct synthetic accounts and the existing test-only throttler overrides. Require a loopback test database in both modes. Preserve the existing per-suite assertions, including cookie/bearer and neutral/v1 access, owner isolation and unchanged foreign rows, measurement update/delete races, legacy Trainer and Admin realm isolation, private statistics, stale notification owner fencing, consent timestamps and conflicting concurrent settings writes. Successful non-idempotent writes are not replayed as interceptor controls.

Local verification: frozen-lockfile offline install, Prisma generation, full API E2E typecheck, all 32 migrations on fresh disposable PostgreSQL 17, bilingual catalog seed, and both focused suites passed: 32 measurement and 24 settings tests (56/56 total; 28 per mode, 12.56 seconds). The test-owned PostgreSQL and Redis containers were stopped after the run. Existing pg concurrent-query deprecation warning observed. Eight handler rows advance to dual-suite evidence; 52 selected-rehearsal rows remain. This is suite-level coverage, not exhaustive per-route interceptor parity, live Redis failover, staging or signed rollback evidence. No runtime registration, schema, dependencies, OpenAPI or deployment changed. Global guard remains disabled and cutover stays HOLD.

### Workouts — dual-mode lifecycle and concurrent writes

Base: `73f3b5f99a7ac669eda67aba2c445c9620b5bb4e`. Run the complete existing Workouts HTTP/PostgreSQL suite in baseline and declaration rehearsal modes with separate synthetic fixture lifecycles. All test-created HTTP applications (including the peer applications used for concurrent operations) use the same selected mode. Both modes require disposable loopback PostgreSQL; the existing test-only throttler override and controlled concurrency probes remain unchanged. Preserve personal workout isolation for cookie/bearer and neutral/v1 routes, protected-field and private-exercise denials, list/detail/export reads, creation idempotency, lifecycle transitions, conditional set revisions across instances, concurrent completion/cancellation, assignment-linked creation and historical relationship privacy. Existing successful mutation tests run on independent mode fixtures; no non-idempotent replay for comparison is introduced.

Local verification: frozen-lockfile offline install, Prisma generation, full API E2E typecheck, all 32 migrations and bilingual catalog seed on fresh disposable PostgreSQL 17; 134/134 HTTP tests passed (67 per mode, 26.60 seconds). Task-owned PostgreSQL and Redis containers stopped after the run. Existing pg concurrent-query deprecation warning observed. Nine workouts handler rows advance to dual-suite evidence (100 total; 43 selected-rehearsal remain). Assignment and program rows retain their existing classifications pending dedicated review. This is suite-level evidence, not exhaustive per-route interceptor differential coverage, mixed-mode cross-instance or live staging/rollback evidence. No runtime registration, schema, dependencies, OpenAPI or deployment changes. Global guard stays disabled; cutover HOLD.

### Training programs and assignments — nested authorization matrix

Base: `9052737f1d18edc2385a5c82ed654fdc9ab6638c`. Extend the existing dual-mode published-versions HTTP suite rather than duplicating repository-only tests. Its existing 13 program/version handler matrix and successful lifecycle cover create, edit, publish/review, clone, nested content, assignment creation, completion and cancellation. Add explicit guest, athlete, foreign Trainer (cookie and bearer), and untrusted-origin denials for all 11 remaining nested workout/exercise/set mutation handlers on both neutral and v1 paths. Reuse the owner's issued credentials while a persisted inactive Trainer profile overrides legacy role eligibility; verify the complete persisted nested version is unchanged by the denied writes. Restore the fixture's original profile state in finally. Extend assignment list/detail participant reads (cookie/bearer), foreign empty-list and detail/write denial, and guest/athlete cancellation denial; assert denied requests leave the assignment row unchanged. Preserve earlier selected interceptor differential assertions and successful independent fixture mutations.

Local verification: frozen-lockfile offline install, Prisma generation, full API E2E typecheck, all 32 migrations and bilingual seed on fresh disposable loopback PostgreSQL 17. Nine suites and 104/104 tests passed (20 HTTP cases, 10 per mode; 84 service/repository integration cases executed once, not dual-mode), 23.56 seconds. Existing pg concurrent-query deprecation warnings observed. Task-owned PostgreSQL and Redis containers stopped after the run. Advance 29 program/assignment handler rows to dual-suite evidence (129 total; 14 Admin selected-rehearsal remain). This classification is suite-level, not exhaustive per-route interceptor parity, all malformed input/ancestry combinations, or live staging/rollback proof. No production registration, schema, dependencies, OpenAPI or deployment changed; global guard stays disabled and cutover HOLD.

### Admin — final dual-suite evidence extension

Base: `3cac0665d10d0237ca3c1daad80aa6701426d834`. Run Trainer Review and Admin Inbox HTTP suites in baseline and test-only declaration rehearsal modes on separate synthetic fixtures, requiring disposable loopback PostgreSQL. Preserve real Admin cookies, ordinary/bearer realm rejection, Origin and current operator permission checks, DTO ordering, concurrent trainer decisions, outbox effects, owner fencing and foreign notification isolation. Scope Trainer Review cleanup to its fixture users' notifications and outbox events. Re-run the existing dual-mode Admin directory/session/dashboard and foundation suites, including real TOTP assurance and dormant membership denial, and the real-provider dashboard integration suite.

Local verification: frozen offline installation, Prisma generation, full API E2E typecheck, 32 migrations and bilingual catalog seed on fresh disposable PostgreSQL 17; 162/162 tests across five suites passed (88 Admin directory/session/dashboard, 34 foundation, 30 Trainer Review, 8 Admin Inbox, 2 dashboard provider integration; 80 per HTTP suite mode combined and 2 provider cases run once), 67.46 seconds. Existing pg concurrent-query deprecation warning observed. Task-owned PostgreSQL and Redis containers stopped after the run. Advance the last 14 handler rows to dual-suite evidence: 143 dual-suite, zero selected-rehearsal, zero baseline-reference. All 283 method/path entries remain mapped; exhaustive per-route differential/transaction variants, exact-head CI, signed staging and rollback are separate acceptance gates. No runtime, schema, dependency or deployment changes. Global guard remains disabled; cutover HOLD and AUTHZ10/Beta NO-GO.

### AUTHZ09.5c — final local composition reconciliation and candidate handoff

Reviewed main: `40bd9b6691f95e9f9a0b88177e5be927572abcb8` (#1759). The route ledger records 143 dual-suite rows in 15 groups and all 283 method/path entries. A source review confirmed at least one baseline/rehearsal source referencing the declaration guard per group; this is not proof that every individual route or predicate has a differential assertion. The program-residual group also includes a repository-level integration source that is not a dual-mode HTTP suite. The canonical ledger contract passes.

The existing real AppModule composition suite now enumerates the actual Nest container controller registrations rather than relying only on a static audience-module inventory. It rejects duplicate controllers, unclassified handlers and category count drift, checks the live global guard registry has exactly one AuthenticationGuard and neither vendor AuthorizationGuard nor the candidate AuthorizationDeclarationGuard, and rejects unexpected request-scoped global guards. Existing actual Express method/path and complete OpenAPI checks remain. This verifies composition, not exhaustive execution-order or business-policy parity. The separate Worker composition and two-app shared-store revocation regressions also pass.

Local receipt: frozen offline install, Prisma generation, API E2E typecheck, 32 migrations and bilingual seed on disposable PostgreSQL 17 and Redis 7. Five focused unit files (50/50 cases) and three integration/E2E files (79 AppModule composition, 15 Worker composition, 5 cross-instance; 99/99 cases) passed. Ledger 1/1 passed. Task-owned stores removed. No current staging, signed image, rollback or populated performance receipt was generated. Prior separate-process and three matched performance receipts remain tied to their original source SHA, not silently promoted to current main.

Issue #1608 was manually closed as completed on 2026-12-14; preserve that issue state. Closure is not evidence of a signed staging rehearsal, rollback, or explicit global-guard cutover approval. Do not infer release approval from issue status. The following handoff is still conditional:

| Candidate prerequisite  | Required evidence / current decision                                                                                                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and acceptance   | Exact current main/PR CI; review unresolved per-route predicate, error, and transaction variants against the ledger.                                                                                                                                                        |
| Isolated executable     | Review a separate candidate entrypoint and build with only the structural declaration guard appended to the existing authentication chain. No production flag/default-entrypoint change; keep vendor global guard off. Verify the actual composed handlers and guard order. |
| Signed identity         | Obtain owner approval of exact candidate SHA and scope before signing/build publication. Distinct immutable runtime/migration digests, verified provenance, scans and CI; no reuse of baseline smoke receipts.                                                              |
| Private staging         | Confirm isolated PostgreSQL/Redis, credentials, backup/restore receipt and two independently running API processes. No production traffic or real-user fixture replay.                                                                                                      |
| Acceptance and rollback | Execute negative/positive matrix, shared authority revocation, populated paired metrics and signed two-release runtime-only rollback. Stop on any unexpected denial, escalation, disclosure, policy duplication or drift.                                                   |
| Cutover                 | Separate explicit owner decision; global guard remains disabled. AUTHZ10/Beta NO-GO pending required evidence.                                                                                                                                                              |

This change does not implement, build, sign, publish or deploy the isolated candidate. It does not change normal runtime, dependencies, schema, routes, permissions or the separate Admin/Worker gates. Rollback of this review/test slice is a normal revert.

### AUTHZ09.5d — isolated local candidate executable

Base: `f8615c2350d10db740d0c19324aca6d02f1bd449` (#1760). The separately invoked `apps/api/test/support/authorization-candidate.entry.mjs` uses the compiled real AppModule through NestFactory, without Test.createTestingModule or throttler overrides in the candidate. It appends exactly one structural AuthorizationDeclarationGuard after the existing global guards, checks authentication is registered exactly once and rejects vendor-global or duplicate declaration activation. Existing local feature policies remain authoritative. URI versioning, CORS, CSRF and DTO validation are enabled; the listener is ephemeral and loopback-only. Normal `src/main.ts`, runtime CMD, build configuration, schema, dependencies and routes are unchanged. The candidate lives outside the normal TypeScript build and under the test tree excluded from the normal API Docker context.

The executable refuses startup before importing the application unless explicitly opted in, NODE_ENV=test, matching loopback TEST_DATABASE_URL/DATABASE_URL (database suffix `_test`) and TEST_REDIS_URL/REDIS_URL are supplied, notification jobs and membership shadow mode are off, no SMTP, OpenAPI, metrics, trusted proxy or external avatar path is enabled, origins are loopback, and the working directory is empty. These checks are guardrails, not attestation that a database contains synthetic data. Use newly created stores and a minimal explicit environment only. A fixed readiness/refusal marker excludes raw environment values; shutdown handles signals and optional harness IPC, with a bounded 120-second unattended lifetime. This is a local candidate entrypoint using a normal compiled build, not a signed or independently packaged staging image.

Run with a freshly migrated disposable loopback PostgreSQL and Redis, and explicitly separate the two Vitest invocations (AppModule captures configuration on import):

```sh
pnpm --filter @ovranto/api build
AUTHZ_PROCESS_REHEARSAL=1 AUTHZ_CANDIDATE_REHEARSAL=0 pnpm --filter @ovranto/api exec vitest run --config ./vitest.config.e2e.ts test/integration/auth/authorization-process.integration.e2e-spec.ts
AUTHZ_PROCESS_REHEARSAL=1 AUTHZ_CANDIDATE_REHEARSAL=1 pnpm --filter @ovranto/api exec vitest run --config ./vitest.config.e2e.ts test/integration/auth/authorization-process.integration.e2e-spec.ts test/e2e/infra/app-composition.e2e-spec.ts
```

Local receipt: frozen offline install, Prisma generation, API build and E2E typecheck, 32 migrations and bilingual seed on fresh disposable PostgreSQL 17 and Redis 7. The initial attempted two-mode suite in one Vitest invocation failed three candidate cases with 401/403; isolate each mode in a separate invocation rather than sharing cached AppModule configuration. The independent original fixture run passed 3/3 (3.27s); the independent candidate plus normal composition run passed 82/82 (3 candidate cross-process and 79 normal composition; 4.59s). The candidate additionally refused nine invalid startup configurations, passed health/readiness and guest denial, and exited cleanly on harness stop. Shared-store ordinary logout/refresh revocation, Trainer approval withdrawal and Admin session revocation passed with the real candidate throttler. No policy assertions were relaxed. The test baseline still overrides the throttler; this is not matched production performance or rate-limit equivalence. Task-owned database and Redis were removed.

Next gate: review a distinct image/entrypoint build contract and private staging network/configuration, then obtain owner approval of exact SHA and scope before building/signing/publishing the candidate. The normal release image must not gain a candidate selection path. Current local-only entrypoint does not yet support an external staging listener or production-mode configuration; no signed image, deployment, populated load, live rollback, or cutover is authorized or claimed. HOLD; AUTHZ10/Beta NO-GO.

### AUTHZ09.5e — isolated container packaging contract

Base: `db3b3fdce5ba0581064f1a19f1b1d3c31a8827b8` (#1761). The separate `apps/api/Dockerfile.authz-candidate` target derives from an explicitly supplied immutable runtime digest, copies only the reviewed rehearsal entrypoint through a separate deny-by-default build context, labels the candidate role/source/base and sets a distinct ENTRYPOINT. The normal API Dockerfile, release/publish workflows, production Compose and migration target remain unchanged. The candidate uses production dependencies, non-root UID, an empty working directory, no default opt-in, no inherited fixed-port health check, and the existing loopback-only, test-mode startup constraints. The inherited EXPOSE metadata is not permission to publish a port. The build rejects mutable base tags and malformed source SHA; these syntactic checks do not authenticate the base or authorize publication.

For a **local unsigned packaging check only**, use the following command with an already reviewed runtime digest and candidate source SHA; the shell variables must be populated from actual identities, not placeholders or mutable tags:

```sh
docker build --network none -f apps/api/Dockerfile.authz-candidate \
  --target authz-candidate \
  --build-arg AUTHZ_BASE_RUNTIME="$RUNTIME_DIGEST" \
  --build-arg AUTHZ_CANDIDATE_SOURCE_SHA="$SOURCE_SHA" \
  -t ovranto-authz-candidate:local .
```

The missing default base argument is intentional (BuildKit may report InvalidDefaultArgInFrom); no implicit runtime is allowed. Before signed use, independently verify the runtime and migration provenance, exact matching reviewed source SHA and publisher identity. The candidate label alone is not proof of those identities. Use an isolated internal Docker network with a fresh PostgreSQL 17 container and Redis 7 sharing that network namespace. Run the paired migration image against the disposable database. Start the candidate with the same dedicated namespace, explicit test-only settings from AUTHZ09.5d, read-only root, dropped capabilities, no-new-privileges, capped CPU/memory/PIDs and tmpfs. No host ports, existing staging services or production secrets. Read the sanitized readiness marker and test from inside that namespace. Require live/ready 200, anonymous profile 401, non-root UID and clean SIGTERM exit. Remove only task-owned containers and network. The two-minute lifetime is a local rehearsal limit; it is not a long-lived staging service contract.

Local packaging receipt: derived from the already available older runtime `ghcr.io/sauron9521/ovranto-full-stack-runtime@sha256:5b6196c7492def7ecf9a30e5d4b4ca21d3c264ff9993515a3aed23372673cc88` and paired migration `ghcr.io/sauron9521/ovranto-full-stack-migrate@sha256:a43a943a049792073d056320641223f84d7b3a49e3c26e5726179bbe25d4f2f2`, both labeled source `18b48f43e92e40984eb599e21149dc9ed21224b5`. They are not exact candidate source builds; the lockfile differs. No fresh signature verification was performed. Initial image packaging failed because COPY mode 0444 also removed traversal permission from new directories; use 0555 and a build-time non-root readability check. Local unsigned image build, default-start refusal, 32 migrations, live/ready 200, guest profile 401, non-root runtime and clean SIGTERM passed. Task-owned containers and internal network removed; no port published. This is packaging and startup evidence only, not signed current-source staging, populated performance or rollback acceptance. No change to Contabo or production. Exact-source signed candidate build/publication requires separate owner approval and a reviewed dedicated workflow; cutover HOLD, AUTHZ10/Beta NO-GO.

### AUTHZ09.5f — manual signed candidate publication workflow

Base: `c83f0876f99b9617da3fe7eed3c73c9cf181823c` (#1762). `.github/workflows/publish-authz-candidate.yml` is a dedicated manual workflow on canonical repository main only. It defaults to NO_PUBLISH and requires explicit PUBLISH_AUTHZ_CANDIDATE. All external actions are pinned to reviewed tag-resolved commits. Ordinary release, deployment and runtime selection workflows are unchanged.

After merging this workflow and obtaining the owner-approved exact main SHA, require green CI and Web/Integration E2E for that SHA. First obtain a successful full-stack release and signed full-stack publisher receipt for the same application source. In Actions, choose **Publish verified isolated AUTHZ candidate** and provide:

| Input          | Required identity                                                                 |
| -------------- | --------------------------------------------------------------------------------- |
| source_sha     | Exact reviewed current main checkout and full-stack source SHA (40 hex).          |
| release_run_id | Successful full-stack release builder run for that source.                        |
| publish_sha    | Exact main SHA of the successful full-stack publisher.                            |
| publish_run_id | Successful full-stack publisher run ID, distinct from builder and candidate runs. |
| confirm        | PUBLISH_AUTHZ_CANDIDATE, only after explicit owner approval.                      |

The workflow reuses the existing signed full-stack verifier: repository identity, builder/publisher runs, manifest and receipt signatures, exact OCI SLSA/SPDX attestations, immutable image refs and pulled identities must pass before candidate build. It derives only from the verified runtime and uses its paired migration digest. The disposable internal-network smoke requires default refusal, successful migration, health/readiness, guest denial, non-root execution and clean shutdown. Candidate SPDX inventory and critical Grype scan must pass before a unique GHCR tag may be pushed. Registry preflight forbids overwriting an existing tag; an interrupted publication is not accepted and must not be retried by overwriting its tag. Pull back the image, check the candidate identity and resolve its distinct immutable digest. Verify signed OCI provenance and SPDX against the exact canonical repository ID, source SHA, signer workflow, run and attempt. Sign and verify the receipt binding both base refs, candidate ref/image ID and SHA-256 evidence hashes. Only the successful signed receipt artifact is a publication handoff; the registry tag alone is insufficient.

The separate package is `ghcr.io/sauron9521/ovranto-authz-candidate`. The workflow produces `authz-candidate-digest-<run>-<attempt>` containing receipt, base receipt, SPDX, scan and sanitized smoke evidence; diagnostic-only artifacts do not authorize use. The receipt explicitly records deploymentAuthorized=false and cutoverAuthorized=false. This workflow does not deploy to a VPS, activate the normal runtime guard, or approve production/Beta. Candidate remains loopback-only/test-mode; the next consumer must independently verify the signed receipt and build a dedicated private rehearsal execution plan before deployment.

Local validation: four new publication contract tests plus existing full-stack release, signed staging, GHCR promotion and supply-chain tests (26/26), actionlint with embedded shellcheck, shell syntax and standalone smoke against the previously built unsigned candidate and older paired migration image. The local smoke returned live/ready 200, anonymous profile 401, clean exit; task-owned containers/network removed. This is not exact-source remote publication, registry signature verification or live staging evidence. No workflow was dispatched and no package was published. The first actual manual execution remains a separate approval gate; cutover HOLD, AUTHZ10/Beta NO-GO.

### AUTHZ09.5g — signed publication receipt and private rehearsal admission

Exact owner-approved source `b82c819a83f1ebbe7cd1095bd2e0920841624ea6` (#1763). Main CI 49399583296 and Web/Integration E2E 49399583417 succeeded. Release builder [49401624029](https://github.com/sauron9521/ovranto/actions/runs/49401624029), full-stack publisher [49409474289](https://github.com/sauron9521/ovranto/actions/runs/49409474289) and isolated candidate publisher [49415794180](https://github.com/sauron9521/ovranto/actions/runs/49415794180) succeeded. The candidate artifact 16820766103 (attempt 1) contains the signed receipt and exact-source smoke/scan/SPDX evidence. The committed `infra/release/authz-candidate-admission.json` pins its ZIP and receipt hashes, the candidate image ID and immutable candidate/runtime/migration references, and explicitly denies deployment and cutover authority. The four evidence file hashes independently matched the receipt; live/ready 200, anonymous profile 401 and the candidate container smoke success marker are recorded. This completes publication, not staging acceptance.

Independent verification-only consumer (requires read-authorized GitHub CLI, Node 24 and Python 3, from the reviewed repository checkout):

```sh
node scripts/authz-candidate-admission.mjs
```

It checks repository/run/artifact identity, exact ZIP hash, safe bounded extraction, receipt hash, all evidence, SBOM/critical scan and smoke. It independently verifies candidate receipt and OCI provenance/SPDX with exact signer/run/attempt, downloads the original signed full-stack manifest and receipt (the embedded receipt is reserialized), compares validated content, and independently verifies both base OCI attestations. No Docker pull, container start, SSH, registry write or deploy occurs. Successful verification emits VERIFIED_PUBLICATION_ONLY, never execution approval. An expired artifact, missing signature, changed hash, mismatched identity or failed scan blocks admission. The local GitHub CLI and registry may be slower or lack credentials; failure is not a waiver. Do not substitute another candidate silently; review a new record if necessary.

Private Contabo rehearsal execution design (not authorized by this record):

| Gate                  | Required evidence before proceeding                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner approval        | Review exact candidate/base digests, verify admission, specify isolated rehearsal on Contabo only; no public deployment or production switch.                                                                                                                                                                                                                                                                                |
| Host preflight        | Read-only check architecture, Docker health, available disk/RAM/CPU and current staging services; preserve current staging image identities, health and backup/restore receipts. Define resource budget and abort threshold before starting anything.                                                                                                                                                                        |
| Isolation             | Fresh randomly named internal Docker network and synthetic PostgreSQL/Redis; shared namespace only for rehearsal stores and candidate processes. No host ports, proxy routes, host network, production database, existing staging credentials/volumes or external SMTP. Verify fixture image identities and no unintended egress.                                                                                            |
| Startup               | Pull admitted immutable digests only, independently inspect image ID/labels and non-root entrypoint, verify default refusal; fresh migration fixture and minimal test-only env; read-only root, dropped capabilities, no-new-privileges and resource limits. Use the local smoke script as the starting contract, adapted only in a reviewed execution slice.                                                                |
| Authority and metrics | Real candidate processes share only synthetic stores; run positive/negative matrix including ordinary logout/refresh, Trainer revocation, Admin-only revocation, ownership/relationship boundaries, guard order, populated matched metrics and rate-limit behavior. No production policy overrides. The current 120-second candidate lifetime constrains each run; use bounded batches or separately review a new candidate. |
| Stop and recovery     | Abort on incorrect authorization, leaked data, resource or availability regression, unexpected port/egress or failure to stop. Remove only task-owned rehearsal resources; verify the normal staging service and immutable refs unchanged. Rehearse signed runtime-only rollback separately with two real releases and verified database continuity; isolated cleanup alone is not rollback.                                 |
| Acceptance            | Record exact identities, negative and positive results, timings, sanitized evidence, teardown and host health. Independent review and separate owner cutover approval remain mandatory.                                                                                                                                                                                                                                      |

The existing ordinary signed integrated rollback run 49397300860 succeeded on a prior main revision; it is not AUTHZ candidate rollback evidence. No changes to Contabo, standard entrypoint, database schema, production service or global guard are part of this slice. AUTHZ09 cutover HOLD; AUTHZ10/Beta NO-GO.

### AUTHZ09.6.1 — private rehearsal planning and read-only preflight

Refs [#288](https://github.com/sauron9521/ovranto/issues/288),
[#293](https://github.com/sauron9521/ovranto/issues/293),
[#552](https://github.com/sauron9521/ovranto/issues/552) and
[#352](https://github.com/sauron9521/ovranto/issues/352).
Use the exact SEC05 admission record and completed independent evidence
(see [release review](../../infra/release/README.md)). Do not replace
the accepted staging installation with the candidate. This slice is
a planning contract only, not a privileged execution adapter.

The read-only operator observation on 2026-12-15 confirmed six vCPUs,
approximately 9 GiB available memory, zero used swap, more than 80 GiB
free on the Docker filesystem, cgroup v2 and healthy Docker. All eight
existing staging containers and the independent Minecraft service were
healthy. One stopped unrelated restore-validation container was also
present. Preserve all ten container identities, existing networks,
volumes, ports, firewall, ingress policy and accepted staging receipts.
No Docker create/start/pull/stop/remove or backup operation was performed.

The installed root-owned recovery gate and its acceptance/policy modules
matched the reviewed main file hashes. The existing recovery verifier
validated the private reports and VPS acceptance receipt for accepted
source `18b48f43e92e40984eb599e21149dc9ed21224b5`.
The review timestamp is 2026-12-13T15:17:23.800Z, and the recovery point
is 2026-12-13T14:36:57.725Z. This is an operator-reviewed receipt,
not proof of a new automated restore or a fresh backup. The pgBackRest
full/differential and existing logical backup timer units were not
installed on this observation. No claim is made about other backup
mechanisms. A fresh independently verified encrypted off-host backup
bound to the accepted staging source is still required.

Run the read-only planner with a private sanitized observation, collected
from a trusted host inspection within five minutes. Its field contract is
in [the planner](../../scripts/authz-private-rehearsal-plan.mjs);
the [tests](../../scripts/authz-private-rehearsal-plan.test.mjs) contain
synthetic examples, not actual host observations. The recovery receipt
fields must come from the existing VPS recovery gate, not a manually
asserted PASS. Record any fresh backup only after independently verifying
its source, timestamp, encrypted off-host storage and evidence hash.
If verification is unavailable use a null latestBackup. The planner
validates the shape and age of observations, not their authenticity.

```sh
node scripts/authz-private-rehearsal-plan.mjs private-observation.json "$(openssl rand -hex 16)"
```

The actual observed host passed the resource and health thresholds;
the planner returned HOLD for unverified fresh off-host backup,
separate owner residual-risk and execution approval, and absent
execution adapter. Its overall capacityCandidate flag includes the
recovery evidence gate, not just physical capacity.

| Role        | Memory cap | CPU cap | PID cap |
| ----------- | ---------: | ------: | ------: |
| PostgreSQL  |    768 MiB |    0.75 |     128 |
| Redis       |    256 MiB |    0.25 |      64 |
| Migrate     |    768 MiB |    1.00 |     128 |
| Candidate A |    512 MiB |    0.75 |     128 |
| Candidate B |    512 MiB |    0.75 |     128 |

The migration phase is capped at 1792 MiB, two vCPUs and 320 PIDs.
The two-candidate phase is capped at 2048 MiB, 2.5 vCPUs and 448 PIDs;
migration must terminate before that phase. Overall proposed ceiling
is 3 GiB, three vCPUs, 512 PIDs, ten minutes and a 10 GiB disk reservation,
with at least 3 GiB memory and 20 GiB disk retained after reservation.
Disk reservation is a preflight threshold, not an enforced disk quota;
a later executor must cap writable fixture storage/logs and account
for image pulls. Each candidate still has its existing 120-second
lifetime. Before execution, review exact PostgreSQL/Redis fixture
digests, ownership and writable tmpfs needs, shared namespace behavior,
actual egress restrictions and host pressure/health abort monitoring.
No production data, credentials, network, host mounts or published ports.

Cleanup planning accepts only recorded exact container IDs with their
run-specific label and name; existing container IDs are protected.
Unrecorded resources, mismatched ownership and missing identity are
refused. Stop candidate processes before their dependencies; remove
only the exact recorded empty internal network after reinspection.
No image, volume or system prune is authorized. A future executor must
persist task ownership, handle interruption and reobserve live host
state at each mutation boundary; this pure planner performs no cleanup.

Next slice: independently prove current backup freshness (or separately
approve a bounded backup operation), implement and test the isolated
execution adapter with synthetic fixtures, review the precise resource
and rollback contract, then obtain exact-source residual-risk and
execution approval. No rehearsal, cutover, deployment or Beta approval
is granted by this planning record.

## Owner decision record

| Gate                                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUTHZ-specific performance implementation | Implemented; first CI receipt recorded                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Three matched performance reports         | Three matched local reports passed; owner review pending                                                                                                                                                                                                                                                                                                                                                                                                             |
| Residual behavioral coverage mapping      | Resource, template, relationship/assignment and account/public/operational slices locally passed; route ledger reconciled; four baseline-reference routes rehearsed; catalog/Inbox/dashboard review expanded; measurement/settings/workouts/programs/Admin dual suites locally passed; 143/143 handler rows mapped; actual AppModule composition and Worker/shared-store regressions passed locally; exact-head CI and remaining per-route acceptance review pending |
| Multi-instance revocation                 | Two-app CI and local separate-process tests passed; staging pending                                                                                                                                                                                                                                                                                                                                                                                                  |
| Signed staging rehearsal                  | Pending                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Signed runtime rollback                   | Pending                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Global declaration/guard decision         | HOLD — separate owner approval                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| AUTHZ10 / Beta acceptance                 | NO-GO                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Attach exact commit and image digests, workflow/run links, timestamp, environment, fixture version, observed results, deviations and owner decision. Reconcile [#288](https://github.com/sauron9521/ovranto/issues/288), [#290](https://github.com/sauron9521/ovranto/issues/290), [#293](https://github.com/sauron9521/ovranto/issues/293), [#294](https://github.com/sauron9521/ovranto/issues/294), [#552](https://github.com/sauron9521/ovranto/issues/552), [#352](https://github.com/sauron9521/ovranto/issues/352) and independent Worker acceptance as applicable. Do not close #1608 or alter existing Beta gates on the strength of this plan. Rollback of this documentation slice is a normal revert.
