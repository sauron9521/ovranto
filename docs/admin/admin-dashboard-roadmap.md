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
