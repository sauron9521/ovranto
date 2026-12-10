# Admin readiness dashboard — first verifiable signal

This is a **read-only readiness tile**, visible only after the Next.js
server has independently verified the current cookie session and the
user's `ADMIN` role against the NestJS API.

The server makes a second, unauthenticated, uncached request to the
fixed, private `GYM_API_INTERNAL_URL` at `GET /health/ready`.
The API checks its PostgreSQL connection and throttling storage
readiness; a 200 response with `{ "status": "ok" }` displays a
healthy signal. All other responses, network errors or invalid
upstreams display degraded state without exposing internal URLs.

The page uses existing English and Ukrainian `next-intl` messages.
No client-side fetch, cookie forwarding or credential exposure is
needed for the readiness tile. The page remains dynamically rendered.

**Important limitations:** readiness is a point-in-time check, not
service uptime, latency, revenue, account statistics or business
activity metrics. It does not verify Mobile, Web, Landing or Admin
availability independently. It does not provide moderation CRUD.

Before launching privileged admin operations, design persisted RBAC
delegation, tamper-resistant audit storage, authorization tests and
reversible admin workflows. Existing operator allowlist and structured
logging are foundations, not those completed requirements.

## Internal registration metrics foundation (#296)

The Accounts feature now prepares one internal, unrouted aggregate read.
It counts currently non-deleted accounts created during a fixed rolling
30-day interval, including its start and excluding its end. The service
owns the reference time; the caller cannot specify arbitrary intervals.
The counts include every existing account role and split the cohort into
currently ACTIVE and SUSPENDED accounts. They are not historical signup
events, DAU/MAU, or lifetime totals. A deleted registration is excluded
even if it was originally created in the window.

The service requires the existing `admin.metrics.read` permission under
the current legacy operator policy. The repository rechecks the current
operator row under the existing shared read lock and runs a single
bounded grouped aggregate with a transaction timeout. No individual
account data, identifier or credential is returned. Empty results are
zero; failures must remain unavailable, not synthetic zeros.

No endpoint, generated client or Dashboard UI is enabled in this slice.
Before exposure, review metric semantics, privacy, permission/route
composition, query plans and statement cost on representative data.
Do not add speculative indexes. Workout metrics, moderation, billing
and independent service uptime remain separate.

## Internal workout metrics foundation (#296)

Workouts owns the second private aggregate. A server-owned rolling 30-day
interval uses the same inclusive-start, exclusive-end convention as the
registration cohort. It reports the number of workouts created in the
window and their current PLANNED, IN_PROGRESS, COMPLETED and CANCELLED
statuses. Separately, it counts currently completed workouts whose
completion timestamp falls within the window, including workouts created
earlier. These are different measures, not a completion-rate denominator
and numerator. Both exclude workouts of currently deleted athletes.
No athlete identities, notes, exercise names or set results are returned.

The internal service requires the existing legacy `admin.metrics.read`
permission and rechecks the current operator through Accounts' existing
locked capability reader before querying. The two aggregate statements
share one bounded repeatable-read transaction. That reader takes an
exclusive user lock; measure contention and query cost before exposing
the service. Errors must stay unavailable rather than becoming zero.

This provider is private to Workouts; no controller, exported provider,
client contract or Dashboard UI is added. Before exposure, coordinate a
reviewed read boundary, consistent dashboard reference time, permission
and privacy review and representative query plans. No index is added
without measurement. These counts do not establish DAU/MAU.

## Internal workout participation metrics (#296)

The same authorized workout snapshot reports distinct athletes with at
least one currently COMPLETED workout in rolling 24-hour, 7-day and
30-day windows. Each window includes its start and excludes the common
reference time. Athletes with multiple completions count once per window.
The intervals are nested; do not sum them. Workouts of currently deleted
athletes are excluded; suspended but non-deleted athletes retain their
historical completions. A missing completion timestamp cannot qualify.

The existing completion count and all three participation counts now
share one parameterized PostgreSQL aggregate. No athlete identities are
materialized outside the database. Counts are converted to safe JSON
integers and malformed or unavailable results fail closed. The service
retains the same permission checks, snapshot and transaction timeout.

This is workout participation, not general product DAU/WAU/MAU, login
activity or retention. Do not infer usage of other product features from
these measures. No new tracking, route, index or UI is enabled. Query
plans, privacy and load evidence remain required before exposure.

## Synthetic dashboard query-plan baseline (#296)

The test `test/e2e/infra/performance-admin-dashboard.e2e-spec.ts` uses the
existing test-database guard and sanitized EXPLAIN reporter. It inserts
1,000 synthetic accounts and 20,000 workouts over 90 days, executes
three samples of each of the three SELECT aggregates, rolls back the
fixtures, and verifies their absence. SQL statements and bind values
are never printed. Only allowlisted plan information is reported.
No wall-clock timing threshold is asserted in CI.

Run against an isolated, disposable PostgreSQL database whose name ends
in `_test`, with the current migrations applied:

```sh
API_PERF_EXPLAIN_REPORT=1 pnpm --filter @ovranto/api test:e2e \
  test/e2e/infra/performance-admin-dashboard.e2e-spec.ts
```

Set `API_PERF_ADMIN_DASHBOARD_ANALYZE=1` only in a dedicated disposable
database to refresh planner statistics. Do not use it on a shared
test worker, staging or production.

### Initial measured baseline (2026-12-10)

Source: main `1d62980e` plus the test in this PR; Ryzen 7 5700X local
host, PostgreSQL 17.12 (isolated Docker container, tmpfs data directory,
current migrations, ANALYZE enabled). Three samples per query, warm
shared buffers. Times are PostgreSQL EXPLAIN ANALYZE execution time,
not end-to-end API latency.

| Aggregate             | Samples (ms)          | Median (ms) | Root buffer hits / reads |
| --------------------- | --------------------- | ----------: | -----------------------: |
| Registration cohort   | 0.145 / 0.141 / 0.111 |       0.141 |                   27 / 0 |
| Workout cohort        | 3.006 / 3.081 / 3.230 |       3.081 |                  515 / 0 |
| Workout participation | 2.889 / 2.912 / 2.432 |       2.889 |                  515 / 0 |

All plans used sequential scans; the workout aggregates used hash joins.
The final participation sample estimated 416 qualifying workout rows,
but returned 1,665 at the scan (4.00x estimation error). The cohort
scan estimate matched its 6,657 qualifying rows. No new index or
statistics object is justified by this small, warm-cache baseline alone.

The registration and created-workout probes are fixed SQL equivalents
of the Prisma groupBy queries, not captured generated statements. The
participation probe reproduces the existing aggregate predicates and
expressions. These measurements do not establish actual service latency,
concurrent operator-lock cost, cold-cache I/O or production capacity.
Before exposing the endpoint, review actual generated statements and
permission/transaction boundaries. A larger, distribution-aware test,
concurrent reads/writes and comparison of candidate index costs remain
required before setting production performance budgets or changing schema.

## Internal dashboard metrics composition (#296)

The dormant Admin dashboard interface adapter combines the two existing
privileged readers with a single server-generated reference time. It
performs them sequentially, preserving both current-operator checks and
bounded transactions. No direct persistence or cross-feature repository
imports are introduced. Workouts exposes only its existing authorized
aggregate service via its feature module and public-api contract.

The result contains a common interval, registration totals, created
workout status totals, completion count and distinct workout participants.
The adapter allowlists fields and rejects malformed counts, inconsistent
windows or arithmetic, and partial failures. A common time boundary is
not an atomic MVCC snapshot across the two reads. A failure in either
read prevents the result from being returned.

The module remains unregistered in the live Admin API and contains no
controller. Before exposing a route, review the trusted cookie principal,
permission, origin, session purpose, rate limit, audit and no-store
response behavior. Review actual generated queries and contention,
including the existing exclusive Workouts operator lock. API schema,
generated client, UI, and staging acceptance remain separate steps.

## Composed service integration baseline (#296)

The candidate response contract is a strict, local Zod schema for the
existing aggregate-only projection. It rejects unknown fields, invalid
timestamps and counts outside the nonnegative safe-integer range. It is
not yet a registered OpenAPI operation or generated client contract.

The integration test
`test/integration/infra/admin-dashboard-metrics.integration.e2e-spec.ts`
uses the actual Nest feature modules, PostgreSQL and existing permission
checks, not mocked aggregate readers. It validates fixture deltas,
deduplication, deletion exclusion, response shape, four concurrent reads
and rejection of unauthorized or suspended operators.

Measured on 2026-12-10 against isolated PostgreSQL 17.12 in Docker
(tmpfs, current migrations, 100 synthetic athletes and 2,000 workouts):

| Sample       | Service elapsed (ms) | Driver calls | Driver total (ms) |
| ------------ | -------------------: | -----------: | ----------------: |
| Sequential   |                34.30 |            8 |             19.17 |
| Concurrent 1 |                45.81 |            8 |             25.69 |
| Concurrent 2 |                67.43 |            8 |             27.92 |
| Concurrent 3 |                82.23 |            8 |             40.49 |
| Concurrent 4 |                96.44 |            8 |             43.54 |

All calls completed without driver errors. Optional reporting uses
the existing request-local timing collector and excludes identities,
SQL, bind values and result payloads. Timing is observational, not a CI
latency threshold. Run with `API_PERF_EXPLAIN_REPORT=1` against a
disposable migrated test database to reproduce the service profile.

This sample uses the same operator for all four concurrent reads and
includes service validation and transaction overhead, but excludes HTTP
transport, cookie authentication, origin checks and rate limiting.
It does not isolate lock-wait time or establish production capacity.
Larger mixed read/write workloads and route-level security acceptance
remain outstanding. Before adding a controller, choose its explicit
feature owner under ADR-010 and keep the controller ownership guard
intact. No HTTP route is enabled by this change.

## Dashboard HTTP read boundary (#296)

Admin Accounts owns the controller under the existing ADR-010 audience
declaration. The same-audience Dashboard composition module exports only
its aggregate adapter; it owns no controller and never imports Prisma.
The read-only GET /admin/dashboard/metrics and its v1 URI form use the
existing dedicated Admin cookie authentication, origin and session-purpose
guards, explicit admin.metrics.read gate, analytics rate limit (20/minute),
private API no-store middleware and success audit. Both feature readers
retain their current-account checks. No permission or MFA policy changes.

The response uses the strict aggregate schema as its OpenAPI source and
rejects malformed projections. The interval remains server-owned and
fixed; no filter, identity or arbitrary SQL input is exposed. Audit is
logging-only under the existing Admin audit policy. This route is not a
billing or independent uptime metric. Staging acceptance and UI remain
separate; the earlier small synthetic latency sample is not a production
performance guarantee.

## Admin overview metrics (#296)

The protected Next.js overview reads the metrics endpoint on the server after verifying
the Admin session. The API owns the reporting interval and permission decision. The UK
and EN views distinguish workouts created in the window from completions during the
window, and show unique workout participants for each rolling interval. Manual refresh
rechecks the session and requests fresh data. Contract and component tests cover
real zeros, malformed data and access changes. The real-API browser suite compares
the rendered counts against PostgreSQL-backed API results. A metrics 401 is distinct
from a console session failure: the canonical session is rechecked, and only the same
currently verified principal may retain the console shell without any metrics. Failed
or mismatched revalidation denies the console. The membership-v2 authority and metrics
route authorization remain unchanged; this does not approve their rollout.
