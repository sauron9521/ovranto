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
