# API performance baseline (Issue #313)

This first slice provides a **read-only, sequential HTTP sampling harness** for a
local API using disposable or synthetic test data. It captures reproducible
latency and decoded response sizes for four critical read paths. It does **not**
change HTTP contracts, Prisma schema, migrations, indexes or caching.

## Routes and fixture ownership

| Key                 | GET route                         | Why measure                          |
| ------------------- | --------------------------------- | ------------------------------------ |
| `users-me`          | `/users/me`                       | Authenticated user/profile read      |
| `workouts-summary`  | `/workouts?view=summary&limit=20` | Athlete workout list in compact view |
| `training-programs` | `/training-programs?limit=20`     | Accessible training program list     |
| `exercises`         | `/exercises?limit=20`             | Global/private exercise catalog read |

Use one **disposable PostgreSQL test dataset**, fixed account capabilities,
identical seeded row counts, and an unexpired bearer access token for that
account. Capture the dataset seed revision, API commit SHA, PostgreSQL version,
machine specification and configuration beside the report. Never put real user
records or a credential into committed artifacts.

## Local collection

Start a local API on `127.0.0.1:3001` backed by a **test** database. Obtain a
valid access token using the normal test login flow; supply it only through an
environment variable (never via a CLI argument). Do not run against production.

```sh
export API_PERF_BASE_URL=http://127.0.0.1:3001
export API_PERF_TOKEN='<test-account-access-token>'
pnpm perf:api:baseline > /tmp/gym-api-baseline.json
```

Defaults: **2 warmups + 25 recorded requests per route**, one concurrent
request, 150 ms pause between requests, ten-second timeout per request.
Maximum recorded samples: 40 per route. To target just one route, set
`API_PERF_ROUTES=workouts-summary`; comma-separated keys are supported.
Optional `API_PERF_SAMPLES`, `API_PERF_WARMUP`, and
`API_PERF_PAUSE_MS` control repetition and pacing. Non-200 HTTP responses,
including rate-limit errors, cause the run to fail without logging response
bodies. Only HTTP loopback origins are accepted; redirects are not followed.
The same route allowlist and sampling limits apply to direct runner calls.
Transport and body-read failures omit raw exception details.

Record a repeatable **before** report at a fixed git SHA and dataset. Apply
an optimization separately; collect an **after** report with the same token
role, database fixture, host, API settings and sampling options. Compare
route-by-route p50/p95 latency and body-size percentiles; do not compare
numbers obtained with different fixtures or warmup/concurrency settings.

Latency includes full response-body consumption (not just time-to-first-byte).
Response bytes are **decoded** payload bytes, not compressed network bytes.
Nearest-rank p95 uses the sorted sample at `ceil(0.95 * N)`; with only
25 samples it is still a coarse tail estimate, so treat early results as
exploratory rather than a statistically stable performance SLO.
JSON output has no tokens, response bodies, arbitrary URLs or user labels.

### Established load tools

Retain the sequential baseline contract for now. [Autocannon](https://github.com/mcollina/autocannon)
provides HTTP/1.1 load generation and histogram percentiles;
[k6](https://grafana.com/docs/k6/latest/using-k6/metrics/reference/) provides
request-duration trends and separate network data metrics. These are useful
for a separate load-testing profile, but are not proven equivalent to the
Node fetch wall-clock, nearest-rank and decoded-body metrics above. A
replacement requires a controlled fixture comparison, identical pacing and
warmup exclusion, status and redirect handling, decoded byte counts and
report compatibility. No new load-tool dependency or methodology change
is introduced by this cleanup.

## Populated HTTP + Prisma query baseline (fifth slice)

The **test-only** PostgreSQL E2E suite measures the same four authenticated
GET requests with both HTTP wall-clock timing and Prisma query-event counts,
using **one sequential request window** per sample. The fixture consists of
one athlete, one legacy trainer, 128 planned workouts, 128 trainer programs
(with 128 draft versions) and 128 global exercises. Row payload shapes,
timestamps and list page sizes are fixed; randomly generated IDs prevent
collisions with parallel test runs. These are minimal synthetic rows, not a
realistic production dataset of exercise sets, translations or assignments.

The suite requires `TEST_DATABASE_URL` pointing to a disposable database whose
name ends in `_test` and the normal test Redis configuration. It inserts
fixtures before opening the measurement windows, checks the row counts, then
cleans up **only its own fixture IDs**, including dependent program versions
and authenticated test accounts. It does not truncate or reset shared tables.

From the monorepo root:

```sh
API_PERF_PROFILE_REPORT=1 pnpm --filter @ovranto/api exec vitest run --config vitest.config.e2e.ts test/e2e/infra/performance-query-count.e2e-spec.ts
```

Defaults: **2 warmups + 25 measured requests per route**, serial requests,
no extra pause between requests. The report line `API_PERF_PROFILE` contains
two separate, comparator-compatible JSON reports, `http` and `sql`, plus an
allowlisted fixture recipe and numeric row counts. An existing
`API_PERF_SQL_REPORT=1` flag remains available to print just the SQL report.
The API PostgreSQL E2E CI suite enables the combined report for review.

The HTTP samples include full-body response consumption and estimate decoded
payload bytes by re-serializing the parsed JSON body (the Nest JSON responses
use compact serialization). This is **not** a measurement of compressed
network bytes. The SQL counts include session/authentication queries, and
potential unrelated scheduled queries if any happen during a window. No raw
SQL, query parameters, cookies, response objects, account IDs or emails are
retained in either report. Production PrismaService and HTTP endpoints remain
unchanged.

Compared with the original two-account-only query-counter suite, this
populated fixture provides meaningful pagination pages for Workouts, Programs
and Exercises. It **does not** claim statistical performance baselines from
GitHub CI: runner contention, cache state and background tasks may vary, and
randomized fixture identifiers mean the database is not byte-for-byte
identical between independent runs. The HTTP loopback sampler above uses a
different protocol/session setup and must not be mixed into the same
request-level trace.

## PostgreSQL plan captures (third slice)

The dedicated `performance-explain.e2e-spec.ts` test runs **four fixed,
read-only SQL SELECT shapes** against a disposable PostgreSQL 17 database:
a current-user lookup, workout-summary list, trainer program list, and global
exercise list. The test creates two synthetic accounts and 128 workout,
128 program, and 128 exercise records inside an interactive Prisma transaction.
It runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, then deliberately **rolls
back the transaction**, including all fixture rows. It refuses any database
whose name does not end in `_test` before opening a connection.

To capture sanitized execution-plan evidence (from the repository root):

```sh
API_PERF_EXPLAIN_REPORT=1 pnpm --filter @ovranto/api exec vitest run --config vitest.config.e2e.ts test/e2e/infra/performance-explain.e2e-spec.ts
```

The report includes fixed route keys, plan node types, table/index identifiers,
row estimates/actuals, execution timing, and shared buffer reads/hits. It
**discards SQL conditions, raw SQL text, query parameters, UUIDs, email
addresses, and returned records**; report values do not include real test
credentials. The API E2E CI job enables this sanitized report in GitHub Actions logs.

These static SELECTs approximate key database access patterns; they do **not**
represent all joins, authorization filters, or nested Prisma queries from the
corresponding HTTP handlers. Fixture inserts are rolled back and PostgreSQL's
planner statistics remain sensitive to pre-existing data and ANALYZE history.
Use an isolated test DB and capture the schema revision, PG version, hardware,
seed configuration, and measured commit SHA beside any reported plan.
This is exploratory, not a stable query-performance SLO.

## Multi-thousand-row Exercises plan inspection (Issue #313)

The dedicated `performance-exercise-plans.e2e-spec.ts` uses a **different,
larger synthetic fixture** from the four-route HTTP and 128-row EXPLAIN tests:
2,048 active global exercises, 256 archived global exercises, 512 privately
owned athlete exercises, 2,048 exercise-to-muscle-group relations and 1,024
equipment relations. Rows have a mix of bench/squat names; the data includes
a single synthetic athlete and two synthetic muscle groups.

It captures eight **fixed, reviewed, read-only SELECT shapes** corresponding
to the exercise repository's global page/count, case-insensitive name
search page/count, muscle-group page/count, equipment-filtered page, and
athlete-visible page. It uses realistic pagination (`LIMIT 20`, one page
at `OFFSET 200`), presence/absence of archived entries, ownership scopes
and relation selectivity. It does **not** capture the raw nested Prisma SQL
projection or full HTTP authorization behavior and therefore is not a
precise route trace.

The suite requires `TEST_DATABASE_URL` with a `_test` database suffix.
All fixtures are created within a single PostgreSQL transaction, and the
test **always rolls back**, then asserts the synthetic exercise IDs and
athlete user are absent. PostgreSQL EXPLAIN runs against that uncommitted
population, without any database-wide `ANALYZE` or production
statistics modifications. The planner may still use stale existing
statistics; the snapshots are exploratory, not index design criteria.

To print allowlisted PostgreSQL plan metadata, with no raw SQL, bind
parameters, user identities, names or returned payloads:

```sh
API_PERF_EXERCISE_PLANS_REPORT=1 pnpm --filter @ovranto/api exec vitest run --config vitest.config.e2e.ts test/e2e/infra/performance-exercise-plans.e2e-spec.ts
```

The API PostgreSQL 17 CI E2E job enables this flag and emits
`API_PERF_EXERCISE_PLANS` in its test logs. Inspect plan node types,
estimated versus actual row counts, execution time and shared buffer
hits/reads together with the **pinned commit SHA**, PostgreSQL version,
fixture size and CI run ID. Do not mix these results with the existing
128-row EXPLAIN suite or interpret them as p95 HTTP benchmarks.
Before modifying indexes or adding caching, reproduce on an isolated
larger dataset with representative distributions and inspect each
affected SQL shape under realistic query conditions.

### Plan-node diagnostics and filter selectivity (next slice)

The Exercises report additionally includes a **bounded, sanitized diagnosis**
for each of the eight SQL plans, derived entirely from PostgreSQL's
allowlisted EXPLAIN JSON nodes:

- `repeatedIndexScans`: index scans with `loops > 1`, such as a nested
  loop repeatedly fetching the same base relation; `actualRows` is reported
  **per loop** and must not be multiplied into an unrelated plan estimate.
- `highBufferScans`: up to four scan nodes ranked by shared
  hit/read blocks. **Parent EXPLAIN buffer counters include child work**;
  do not sum parent and child blocks or treat cache hits as physical reads.
- `rowEstimateOutliers`: up to four scan/join nodes ranked by the
  larger of `estimatedRows / actualRows` and its inverse. Nodes with zero
  planned or actual rows are omitted from the ratio rather than generating
  infinity; limits, sorts, and aggregates are excluded from these
  estimates. Reported factors are observations, **not thresholds or automatic
  index recommendations**.

The numeric fixture distribution is verified separately: of 2,048 active
global rows, 512 contain `bench` in their names (25%), 683 match the
synthetic chest group (33.35%), and 1,024 have the synthetic equipment link
(50%). The test does not assert a specific physical query plan, which may
change across PostgreSQL versions, cache states and statistics.

In PR #585's first isolated PostgreSQL 17 sample, the muscle-filter plans
performed 683 repeated `exercises_pkey` index lookups, while the equipment
page performed 1,024; the latter's join/bitmap relation was estimated at
four rows despite observing 1,024 (256×). The new per-node diagnostics
will surface these same categories without requiring manual traversal
of large JSON trees. **The rows were inserted within an uncommitted
rollback transaction without running ANALYZE**, so that estimate error
may largely reflect missing current planner statistics rather than a
missing index. These are not HTTP measurements or evidence of a
production bottleneck.

## Actual Prisma-generated Exercises SQL trace (test-only)

The populated PostgreSQL 17 Exercises E2E suite now also observes the
**actual Prisma query events** from direct `tx.exercise.findMany` and
`tx.exercise.count` calls for the same eight scenarios. These use the
production `exerciseSelect` projection (including nested muscle-group and
equipment relations), production-style `AND` filters, stable sort, page size
20 and OFFSET 200. Their visibility filter is a **simplified illustrative
athlete/global scope**; this is not a full exercise authorization/HTTP test
and does not execute `ExercisesRepository.findMany`'s array transaction.
The original fixed SELECT EXPLAIN snapshots remain a separate experiment.

The `SafePrismaQueryWindow` has explicit, non-overlapping windows and only
counts SELECT or WITH query events observed while awaiting each Prisma
read. Its output is confined to an allowlist of safe metadata: scenario
key, number of SELECT statements, SHA-256 fingerprints of the **SQL
templates** (not bind values), template byte length, count of distinct
`$n` bind placeholders, a fixed allowlist of referenced relations,
and individual driver-reported query durations in milliseconds, plus the
numeric count of matched exercise records. The profiler deliberately
**does not access `event.params`** and never prints raw SQL templates,
conditions, UUIDs, user data or returned exercise objects. Profile fields
are appended as `prismaReads` inside the existing CI
`API_PERF_EXERCISE_PLANS` sanitized report, following successful
transaction rollback checks.

**Caveat:** Event duration is a driver-observed single-query measurement,
not p95, a HTTP request time, or a PostgreSQL EXPLAIN node's execution
time. SQL fingerprints let us detect changes to emitted statement shape;
they are not guaranteed stable across Prisma or PostgreSQL versions.
The direct Prisma reads do not include separate HTTP authentication,
trainer access policy evaluation or transaction-overhead accounting.
The fixture is uncommitted and has unrefreshed planner statistics. These
observations identify the next SQL pattern for controlled, statistically
interpreted A/B tests; they do **not** justify adding an index themselves.

## Actual ExercisesRepository array-transaction profile (Issue #313)

The additional `performance-exercises-repository.e2e-spec.ts` runs the
**unchanged production `ExercisesRepository.findMany`**, including its Prisma
`$transaction([findMany, count])` and public `exerciseSelect` relation
projection. This addresses the gap between the direct Prisma statements
captured above and the repository's actual pagination/total-count behavior.

The repository array transaction cannot read rows left uncommitted in a
**separate** interactive transaction. This deliberately independent E2E
probe therefore creates **256 active + 32 archived privately owned synthetic
exercises** and optional muscle/equipment links on a `*_test` database,
commits those unique fixture rows, and tests four isolated actor-scoped
read shapes: page 3 (OFFSET 40), name search, muscle-group filter, and
equipment filter. It verifies the expected totals, pagination metadata,
returned row ownership and absence of archived items. An unconditional
`finally` deletes **only the fixture's own exercise IDs, relation
metadata and synthetic user**, then post-cleanup assertions verify
that no synthetic exercises or user remain. Never run on production; this
fixture intentionally differs from the rollback-only EXPLAIN probe.

Each repository call gets its own non-overlapping Prisma query-event window.
In addition to the existing safe SELECT fingerprints, table allowlist,
placeholder counts and timings, the new **opt-in transaction counter**
records _counts only_ of exact `BEGIN`, `COMMIT` and `ROLLBACK`
control events, without recording or printing SQL or bound data. **Only
observed query events are counted:** Prisma 7 / its PostgreSQL driver can
emit `COMMIT` while not emitting a matching `BEGIN` in the query event
stream. A zero BEGIN counter must **not** be interpreted as proof the
repository did not open a transaction; the repository code still uses
`$transaction([findMany, count])`. Its output is under
`API_PERF_EXERCISE_REPOSITORY` in the PostgreSQL 17 API E2E
GitHub Actions logs, alongside the existing `API_PERF_EXERCISE_PLANS`.

The elapsed per-operation time includes the repository call itself,
whereas SQL event timings reflect driver observations. Neither constitutes
an HTTP p95, statistically significant speed-up, a trace of actual
authentication/authorization handlers, or evidence for a specific index.
Do not compare timings between these different fixtures as if they were
A/B results. Before changing ORM loading strategy or indexes, capture
repeated identical-fixture A/B HTTP timings and confirm response equivalence.

## Compare before/after captures

Use the [API performance comparison guide](performance-comparison.md) and
`pnpm perf:api:compare` to validate independent before/after capture bundles
before interpreting latency, Prisma query counts or SQL plans. The populated E2E suite captures
HTTP and query-count metrics from **the same request windows**, while EXPLAIN
is an independent synthetic SELECT experiment and must not be treated as
part of those traced HTTP requests.

For two-revision experiments, use the **manual**
[GitHub A/B workflow](performance-comparison.md#manual-two-revision-ab-workflow-opt-in).
It rejects incompatible fixture/schema revisions, creates two isolated local
PostgreSQL test databases on one runner, and compares hashes of actually
persisted synthetic fixture rows. An A/A run with the same SHA verifies only
the harness; it does not demonstrate a performance improvement.

## Remaining acceptance criteria

Issue #313 remains open for actual **before/after** SQL and HTTP measurements
under identically populated, realistic test fixtures, with explain-plan reviews
and a documented comparison before any query/index/cache optimizations.
Do not enable SQL query logging on production or include bound PII values in
reports. Do not add speculative indexes or caching based on exploratory numbers.

The API's existing `/internal/metrics` histograms are service-wide and
unlabeled (intentional privacy/cardinality design); they must not be
misrepresented as these per-route timings.

## Local HTTP and Outbox contention diagnostic (BW-R08)

This opt-in E2E profile is a bounded same-process diagnostic using the
test-only API composition, a real Outbox service with its own Prisma pool,
and a dedicated migrated/seeded PostgreSQL database. It does not start a
deployed worker or compare queue engines. Use an isolated local database
named `bw_http_profile_test`, with an empty Outbox, no other clients and
explicit matching `DATABASE_URL` and `TEST_DATABASE_URL`. Supply the
normal synthetic test authentication configuration. The guard requires
loopback PostgreSQL, the fixed API pool size and disabled scheduled jobs,
SMTP and Redis. Never point this at an operational database.

```sh
export NODE_ENV=test
export DATABASE_POOL_MAX=4
export NOTIFICATION_DISPATCH_ENABLED=false
export NOTIFICATION_EMAIL_ENABLED=false
export NOTIFICATION_RETENTION_MODE=off
export SMTP_URL= REDIS_URL= TEST_REDIS_URL=
BW_HTTP_PROFILE=1 pnpm --filter @ovranto/api test:e2e worker-http-performance
```

The routine CI suite runs only the report/guard/overlap/workload-plan helper tests. The explicit
profile creates two synthetic accounts, 128 planned workouts and 100 due
security-event Outbox rows; only its own rows are removed. Both phases
use the same authenticated read account and response parity checks.
The test bypasses HTTP throttling in its own test application and stops
its scheduled jobs. This is not rate-limit acceptance. Two warmup waves
precede each phase. Ten measured waves each issue four HTTP reads
(two requests per route); the second phase also runs one real Outbox
batch of ten events per wave. Both finish before the next wave.
The baseline retains the pending backlog. Worker and HTTP Prisma pool
maxima are 2 and 4 respectively; the worker is enabled only through
its explicit test provider values. No SMTP or Redis is contacted.

The `OVRANTO_WORKER_HTTP_PROFILE` JSON line contains fixed workload and
runtime metadata, per-route nearest-rank p50/p95/p99/max wall-clock
latencies, batch durations, overlap count, processed count, elapsed
and active-worker throughput. CPU time, sampled RSS and event-loop
delay describe the combined test/API/worker process, not isolated
worker usage. PostgreSQL session and lock-waiter counts are sampled
between waves and include the observer connection; they are not actual
peaks, acquisition latency or proof of no contention. The fixture's
fixed historical due time is not meaningful queue-lag evidence.
Missing observations are null, never fabricated zeros. Errors or response
parity failures fail the run rather than outputting a success report.
No credentials, IDs, raw SQL or response bodies are retained.

Keep raw reports outside the repository and associate each with the exact
Git SHA, PostgreSQL configuration, host, date, and fixture revision.
Repeat on fresh disposable databases. Report the range across repetitions
and preserve phase order; baseline-first and shared process/cache effects
can bias results. With only 20 recorded requests per route, p99 equals
the maximum and is not a reliable tail SLO. Batch active-time throughput
excludes scheduler pacing and idle time. This is not steady arrival-rate
load, a capacity target or production acceptance. For BW08/BW09, follow
with isolated-process k6 read/write workloads, representative sustained
arrivals, queue age, pool acquisition, CPU/RAM and dependency pressure,
slow-provider/retry cases and exact signed staging evidence. Do not
choose BullMQ or raise concurrency from this profile alone.

### Independent Outbox process variant (BW-R08.4)

Using the same dedicated database, guard and workload above, select:

```sh
BW_HTTP_PROFILE=split pnpm --filter @ovranto/api test:e2e worker-http-performance
```

The parent retains the HTTP application and benchmark observer pool.
An IPC-only child runs the real Outbox service, with its own two-connection
Prisma pool, after validating the exclusive 100-event synthetic backlog.
Both phases start with the child initialized but idle; the second phase
requests one batch per measured wave. No production role, external email,
scheduler or ambient environment is enabled in the child. The parent
checks the independent PID, sequential batch reports, persisted effects,
and clean shutdown; failure cleanup is limited to its own child.
The original `BW_HTTP_PROFILE=1` workload is preserved.

The split report uses fixture `outbox-http-split-v1`. Cross-process overlap
uses the intersection of same-host epoch-aligned monotonic timing windows
for the HTTP wave and actual child dispatch, excluding IPC transit before
dispatch and after completion. It requires at least one overlap and records
the observed count. The split worker active throughput excludes IPC and
idle gaps; measured phase wall time includes IPC and the observer.
The parent CPU/RSS/event-loop samples include the test runner, HTTP
application and observer; the child reports per-batch CPU time, maximum
of RSS samples at batch boundaries, and maximum observed per-batch
event-loop p99 (not a combined percentile). No observation is null-filled
with zero. The idle child's resource usage is not measured in the baseline.
The control/observer pool remains capped at 2, API pool at 4, and child
worker pool at 2; the extra observer pool is a test artifact. Sampled
session and lock-waiter counts remain between waves, not peak or pool-wait
measurements. Startup, test transpilation and monitoring overhead affect
the results; RSS is not production image sizing or exclusive memory.
No sustained-arrival or production-capacity claim follows from this profile.

### Bounded stress and spike variant (BW-R08.5)

Use the same isolated local database and safety settings above:

```sh
BW_HTTP_PROFILE=stress pnpm --filter @ovranto/api test:e2e worker-http-performance
```

The stress profile uses the independent IPC-only Outbox process, fixed
API/worker/observer pool maxima of 4/2/2, and the same two authenticated
read routes. Each wave waits for all HTTP requests and, where enabled,
one real ten-event batch before the next wave. The fixed bounded plan is:

| Phase       | Waves | HTTP concurrency |    Arrivals | Worker batches | Pending at end |
| ----------- | ----: | ---------------: | ----------: | -------------: | -------------: |
| Baseline    |    10 |                4 | 100 initial |              0 |            100 |
| Ramp low    |     5 |                4 |           0 |              5 |             50 |
| Ramp medium |     5 |                8 |           0 |              5 |              0 |
| Spike       |    10 |               32 |         300 |             10 |            200 |
| Recovery    |    10 |               16 |           0 |             10 |            100 |
| Catch-up    |    10 |                4 |           0 |             10 |              0 |
| Post-drain  |    10 |                4 |           0 |              0 |              0 |

Two warmup waves (four HTTP reads each) precede the baseline only.
The 660 measured HTTP reads exclude warmups and login. Initial events
are seeded before the child starts; the spike adds 300 synthetic events
through the existing publisher while the child is idle. Enqueue duration
is reported separately and excluded from measured phase wall time. The
spike is a finite burst, not a sustained or concurrent producer workload.
No dynamic configuration can increase the 32-request/400-event bounds.
Unlike the short profiles, stress uses natural publisher availability
timestamps. Queue depth and oldest currently due pending age are sampled
before arrivals, before each measured phase and after it, not continuously;
an empty queue reports null age. Age is database time minus availability,
not per-event end-to-end latency or a peak measurement.

The report fixture is `outbox-http-stress-v1`. Each phase reports its
own HTTP distributions, processed delta, cumulative processed count,
arrivals, queue observations, actual overlapping dispatch windows and
separate child/parent resource observations. The test asserts the exact
per-wave progress, response parity, all 400 persisted unique effects
with one attempt, zero email deliveries and clean child exit. Existing
short profiles remain available as control workloads. Failures fail the
test, rather than publishing a successful partial report. Routine CI
tests the bounded workload plan, not the expensive opt-in profile.

No external traffic, real email, Redis or enabled production worker.
This short closed-loop, read-only burst is not a maximum capacity test,
an open-loop k6 workload or sustained soak. It bypasses rate limiting
only in the synthetic test application; database samples occur between
waves and may miss transient contention. Phase order, unequal sample
sizes and memory/cache warmup affect comparisons. Use longer representative
authenticated read/write arrivals and isolated role/process resource and
pool acquisition telemetry before sizing, changing concurrency or selecting
a queue engine. A post-drain RSS sample is not leak evidence.

### Paced local soak pilot (BW-R08.6)

Use the same dedicated loopback database and safety settings:

```sh
BW_HTTP_PROFILE=soak pnpm --filter @ovranto/api test:e2e worker-http-performance
```

This bounded pilot runs the separate IPC-only worker process with the
same API/worker/observer pool limits (4/2/2) and authenticated read routes.
It retains 100 initial events and performs five ten-cycle steady phases.
Each steady cycle publishes ten synthetic events before dispatching one
ten-event batch alongside eight HTTP reads. The remaining ten cycles
stop publishing and drain the initial backlog. Each of the 60 worker
cycles is paced to approximately one second, with no overlapping cycles
or unbounded catch-up. A slow cycle is recorded as an overrun instead of
starting another one early. The baseline and post-drain each have ten
unpaced four-request waves; two baseline warmup waves and login are
excluded from the 560 measured HTTP reads. Total work is 600 events,
60 batches and 60 paced cycles (about one minute).

The fixture validates its initial and final exclusive synthetic backlog,
per-cycle progress, natural publisher availability timestamps, response
parity, one durable Inbox effect per event, zero email deliveries and
clean child exit. Each paced cycle records parent and worker RSS and
V8 heap-used samples, worker cumulative CPU milliseconds since its
ready checkpoint, sampled PostgreSQL client sessions/lock waiters, and
the due pending depth and oldest age. Worker memory is sampled at batch
completion; parent memory and database state are sampled after the wave
and before the pacing wait. Empty queue age is null. Each phase also
reports active batch throughput and elapsed-wall throughput separately;
the latter includes pacing, IPC, enqueue and observer overhead within
the phase. CPU time is not CPU utilization; parent CPU includes the
test harness and observer. Cumulative worker CPU includes time between
batches, excluding process startup and final shutdown.

Compare early and late samples, distributions, queue age, and the
post-drain HTTP response; do not impose an unvalidated RSS or latency
threshold. Routine CI runs the bounded plan helpers without launching
the expensive profile. The longer timeout is specific to this opt-in
test and the owned child has a finite watchdog. No production changes,
external email, Redis, or live scheduler activation.

One minute of paced closed-loop reads with sequential synthetic arrivals
is a repeatability and resource-trend pilot, not a multi-hour soak,
open-loop arrival-rate workload, memory-leak proof or capacity/SLO
acceptance. GC timing, JIT, caches, accumulated durable fixture rows,
sampling bias and test-process overhead can all change memory readings.
Follow with sustained representative k6 read/write traffic and worker
arrivals on an explicitly approved isolated staging environment, with
pool acquisition/wait, process and container resources, queue lag,
retry and recovery telemetry. Preserve exact source/image and raw
aggregate evidence.
