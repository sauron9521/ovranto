# OVRANTO API

NestJS 12 / Prisma 7 API, migrated from the existing standalone repository.

## Migration status

- Prisma multi-file schemas are preserved. The active history starts with the frozen `20261114000000_initial_baseline` and includes subsequent forward-only migrations. Legacy SQL migration hashes are audit metadata, not executable migrations.
- NestJS `src/`, unit tests, and e2e/integration test files have been imported.
- API configuration, Prisma seed, ESM package aliases, and pnpm dependencies are restored.
- The root monorepo CI generates Prisma, then runs format, lint, typecheck, unit tests and build.
- Database-backed integration/e2e tests run on disposable PostgreSQL 17 and Redis 7 in CI. Local Docker Compose uses Redis 8 (see the infrastructure guide).
- Production deployment is **not enabled yet**.

## Prisma error classification (DB02)

Use the narrow `#infra/database/prisma-errors` entrypoint to recognize genuine
known request errors from the canonical generated Prisma client. Do not
structurally match arbitrary objects, parse messages, or unwrap causes.
The shared helper returns only the original code or tests explicitly supplied
codes; it does not map business failures, log details, or retry operations.
Keep existing operation-specific mappings and the sanitized HTTP fallback
unchanged until each is reviewed separately. This centralizes ORM class
recognition, not all persistence error handling.

## Transaction boundaries (DB03)

Accounts' locked authorization contracts expose only the operations required by
the owning repository: parameterized raw queries for staff membership, and
raw queries plus the single TrainerProfile lookup for ordinary capabilities.
Their types reject a root Prisma client (including PrismaService) while
accepting the generated interactive transaction client. Callers still own the
transaction: pass the same client that performs the guarded write. This is a
compile-time fence, not runtime proof of transaction provenance; the existing
SQL, lock order, isolation, denial semantics and PostgreSQL concurrency tests
remain authoritative. Do not introduce generic transaction wrappers or move
checks outside the guarded write.

## Notification worker composition (BW-R04)

The existing combined `AppModule` imports `NotificationWorkerModule` explicitly.
That private module owns the PostgreSQL outbox dispatcher, email delivery and
retention providers, while `NotificationsModule` owns the HTTP-facing Inbox
and settings services. Both the root and the worker use the same metrics
registry. The existing five scheduled jobs and their flag defaults are unchanged.

The independent `WorkerModule` and compiled `dist/worker.js` now provide
a **one-shot composition check**, not a runnable worker role. They use
`NestFactory.createApplicationContext` without HTTP, Auth/avatar jobs or
`ScheduleModule`. The check requires an explicit `NODE_ENV=test`, identical
`DATABASE_URL` and `TEST_DATABASE_URL` ending in a database name with the
`_test` suffix, and all notification jobs disabled. It uses the existing
validated configuration, Prisma pool, mail options and private worker
providers, then closes the application context. It does not load a local
`.env` file, start a listener, register cron jobs or send notifications.

Run only against a disposable test database using the usual explicit API
test environment, after building: `node apps/api/dist/worker.js` from the
repository root. The existing combined HTTP entrypoint is unchanged.

Independent role compositions are now exercised in the PostgreSQL E2E suite.
They require the same explicit test-only, disabled-notification environment;
neither is selectable from a production entrypoint or environment role flag.

| Composition                                          | HTTP | Auth/avatar cron jobs | Notification cron jobs |
| ---------------------------------------------------- | ---- | --------------------- | ---------------------- |
| Combined `AppModule` (existing runtime)              | Yes  | 2                     | 3                      |
| `ApiOnlyModule.forCompositionCheck()` (test only)    | Yes  | 2                     | 0                      |
| `WorkerModule.forRoleCompositionCheck()` (test only) | No   | 0                     | 3                      |
| `dist/worker.js` (one-shot check)                    | No   | 0                     | 0                      |

Combined and API-only roots share HTTP imports, guards, filters and middleware.
The split-context test verifies the canonical OpenAPI contract, distinct pools,
disjoint registered schedules and scheduler teardown. The API test uses
disposable avatar storage; worker notification flags remain off. This does
not prove independent process recovery or permit running combined and worker
roles together. Least-privilege configuration, actual schedule handover,
process-level shutdown acceptance, worker metrics/health, capacity and failure-recovery
acceptance remain under BW03/BW09. No queue engine, deployment change or
worker activation is included.

The three notification workers stop admitting new batches/claims when Nest
starts module destruction. Active operations (including result persistence)
are awaited before application shutdown disconnects the Prisma pool. A
30-second diagnostic threshold reports a fixed event if work does not
settle, but does not abandon the wait or disconnect the pool early. It is
not a database cancellation, SMTP deadline or guarantee that a lease is
still valid. Do not force a successful close or retry an
ambiguous send. Existing lease fencing and UNKNOWN recovery remain the
authority. The budget is a candidate, not an approved deployment grace
period; validate actual SIGTERM/SIGKILL, transport and database deadlines,
all runtime shutdown hooks and orchestrator grace before rollout.

### Process-local batch admission (BW-R08)

`NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES` accepts 1, 2 or 3 (default 3,
preserving the prior independent batch concurrency). All three notification
workers share one FIFO permit budget per worker module and process. Each
worker may own one permit or wait for one; repeated ticks coalesce. A
waiting invocation holds no claimed row, lease, transaction or database
connection. It does not advance the heartbeat or count as a completed batch.
Permits cover the whole batch including final persistence; they are released
on success, failure or cancelled admission. Shutdown aborts pending
admissions before drain and prevents new work; active batches still follow
the existing drain and fencing rules. A long batch can delay other workers
with a smaller limit; FIFO prevents repeated admissions jumping the line,
not time-bounded fairness or priority scheduling.

This controls local notification batch concurrency only, not database pool
size, API priority, provider rate, distributed concurrency or a durable
queue. It does not change any job enable flags. Keep the default until an
isolated contention/load test justifies a smaller value. Dedicated deployment
configuration and actual HTTP protection/latency
evidence remain separate acceptance work.

Admission metrics (BW-R08.2) are exposed by the existing private scrape
through a separate synchronous reader. The fixed per-worker counters
distinguish immediate grants, queued grants and queued cancellations,
including cumulative monotonic wait seconds for settled queued requests.
Pending age is omitted unless a request is actually waiting. Permit
saturation does not establish database or API saturation. No new scrape
transport, alert thresholds or deployment configuration are introduced.

### Private worker lifecycle snapshots (BW-R06)

`NotificationWorkerHealthService.snapshot()` reads the three worker-local
lifecycle states without database or SMTP access. Fixed keys only: outbox,
email, retention. The service is private to the worker module and absent
from the API-only composition; it adds no HTTP endpoint or timer. Each
snapshot distinguishes disabled, awaiting first run, idle, running,
draining and stopped; timestamps are epoch milliseconds, while heartbeat
age and active duration use the monotonic process clock. Missing observations
are null, not zero. Disabled ticks and overlapping invocations do not
manufacture a heartbeat. A completed batch (including an empty poll) is
not proof of successful delivery, a healthy provider, or an empty queue.
A failed batch preserves the previous completion timestamp. Health readings
also include the last finished batch duration and completed/failed batch
counts, reset on process restart. The worker module registers a single
local snapshot reader in the existing worker metrics registry. Combined
mode exposes it through the existing authenticated `/internal/metrics`
scrape; API-only mode does not emit the new lifecycle families. Independent
worker composition can render them in memory without an HTTP listener.
Unknown observations are omitted from exposition. See the
[notification operations runbook](../../docs/operations/notifications.md).
No staleness threshold, readiness gate, automated restart, standalone
scrape transport or role activation is approved; those require calibrated
deadlines, private collection and independent process evidence.

### Outbox independent process crash evidence (BW-R07.1)

Run the targeted PostgreSQL integration suite using the normal disposable
test database migration/seed workflow:

```sh
pnpm --filter @ovranto/api test:e2e outbox-process-recovery.integration
```

The suite requires explicit identical `DATABASE_URL` and
`TEST_DATABASE_URL`, `NODE_ENV=test`, a loopback host and a database name
ending in `_test`. Run only against an isolated serial test database with
scheduled workers disabled. The IPC-only child uses the existing tsx
dependency and real Outbox repository and Prisma connections; it accepts
only a dedicated synthetic security event and no mail configuration.
The parent kills its own child at an observed post-claim, pre-commit or
post-commit checkpoint and verifies the exit signal. The pre-commit hook
is test-only, wrapping the real transaction to hold its commit boundary.
Assertions use PostgreSQL state and one Inbox effect, not logs. Expiry is
advanced on only the synthetic row, not the system clock. Stale fences
cannot overwrite recovered or committed state.

This verifies independent OS-process loss for the Outbox repository.
It does not activate the worker role or prove its deployed scheduler,
natural expiry timing, SIGTERM transport drain, external SMTP acceptance
recovery, multi-container behavior, restore or RPO/RTO. Those remain
separate BW09/#923/#351 acceptance work.

### Optional email process crash evidence (BW-R07.2)

The existing PostgreSQL + loopback SMTP integration suite also verifies
three actual SIGKILL checkpoints using an IPC-only child process and the
real email dispatcher. Run with the same local disposable database guard:

```sh
pnpm --filter @ovranto/api test:e2e notification-email.integration
```

The fixture only accepts its synthetic review delivery and a loopback SMTP
sink, with no inherited mail credentials or scheduled jobs. It verifies
recovery from a pre-send claim, process loss after DATA reaches the sink
but before its reply, and process loss after the SMTP acceptance response
but before durable completion. Only the synthetic lease is advanced.
A reclaimed pre-send claim gets a new token, while an expired SENDING
record becomes UNKNOWN; stale completion cannot overwrite it. Assertions
check persisted status, attempts, one logical delivery and actual sink
message/connection counts. No external email is sent.

These are controlled process-boundary tests, not deployed container,
natural expiry, provider reconciliation, restore or exactly-once delivery
proof. UNKNOWN still requires operator reconciliation, never auto-resend.

### Independent process SIGTERM evidence (BW-R07.3)

```sh
pnpm --filter @ovranto/api test:e2e worker-sigterm.integration
```

The local disposable database test forks a minimal IPC-only Nest context
using explicit real Outbox, retention service and Prisma provider values
(no scheduler, HTTP or SMTP). With one permit, it pauses a real claimed
Outbox event before processing and queues retention behind it. A real
SIGTERM invokes Nest shutdown hooks, cancels the queued admission and
prevents further claims. Releasing the test gate allows the actual
repository transaction to finish; the pool shutdown hook verifies the
durable Inbox effect before disconnecting. The parent observes SIGTERM
exit, verifies the second event remains untouched, then processes it
through its separate repository/pool. No lease or system clock changes.

This is controlled OS-process lifecycle evidence, not the deployed
WorkerModule composition, container stop deadline, simultaneous live
replica load, slow dependency, external SMTP drain or rollout approval.
The fixture timeout is a test safety bound, not a production SLO.

### Competing Outbox processes (BW-R07.4)

```sh
pnpm --filter @ovranto/api test:e2e outbox-multiprocess.integration
```

The guarded local PostgreSQL test starts two independent IPC-only Node
processes with real repositories and independent Prisma pools. Both wait
at a start barrier, attempt one claim and hold the result until the parent
observes both responses. It covers one eligible event, two eligible
events and a locked queue head. The losing process gets no claim; a
locked head is skipped rather than blocking another event. The parent
temporarily locks unrelated pending/processing test rows without modifying
them, so the competing claims cannot consume another fixture's event.
All locks are released before processing. The formerly locked synthetic
head is processed separately. Assertions verify unique claims, one attempt
and one Inbox effect per event, with no email delivery. No lease expiry or
clock modification is needed.

This is bounded repository-level concurrency evidence, not an enabled
scheduler, throughput benchmark, multi-replica deployment or global
concurrency limit. Simultaneous API load remains a separate acceptance case.

### Competing email processes (BW-R07.5)

```sh
pnpm --filter @ovranto/api test:e2e notification-email.integration
```

Two IPC-only Node processes execute the real email dispatcher with
independent Prisma pools and the existing loopback SMTP peer. Each makes
one real claim at the start barrier; both hold their results before
admission. The parent locks unrelated test delivery rows temporarily
without modifying them. Exactly one process obtains the synthetic claim,
and the other receives null. After release, accepted SMTP becomes SENT,
a lost DATA reply becomes UNKNOWN, and consent revoked while the claim
is held becomes CANCELLED before SMTP. Assert one logical delivery,
one or zero attempts and actual sink connection/message counts. An
additional dispatcher invocation leaves the terminal row unchanged.
No lease expiry changes, external email or enabled scheduler.

This proves bounded contention for one eligible delivery, not general
exactly-once SMTP delivery, a multi-delivery throughput benchmark or
deployed multi-replica operation.

### Local HTTP and Outbox contention profile (BW-R08)

The opt-in `BW_HTTP_PROFILE=1` profile measures identical authenticated
HTTP read waves with and without a 100-event Outbox backlog drain.
See [the guarded workload and report methodology](../../docs/api/performance-baseline.md#local-http-and-outbox-contention-diagnostic-bw-r08)
for the required dedicated database, fixed settings and limitations.
Use `BW_HTTP_PROFILE=split` for the independent IPC-only Outbox process
variant with separate resource observations and the same workload.
Use `BW_HTTP_PROFILE=stress` for the bounded ramp, 300-event spike and
post-drain recovery workload.
Use `BW_HTTP_PROFILE=soak` for the paced one-minute resource-trend pilot.
Only report helper tests run in routine CI; the local benchmark does not
authorize a production worker or capacity claim.

## Local development

From the monorepo root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @ovranto/api db:generate
pnpm --filter @ovranto/api build
pnpm --filter @ovranto/api test
```

For a local PostgreSQL/Redis stack, follow [infra/docker/README.md](../../infra/docker/README.md).
Copy `apps/api/.env.local.example` to the ignored `apps/api/.env` and keep its
PostgreSQL password aligned with `infra/docker/.env`. Development API uses port
`3001`; Next.js uses `3000`. Start the API with `pnpm dev:api`.

## Integration / e2e tests

The `API e2e / PostgreSQL 17` required GitHub Actions gate verifies two
PostgreSQL 17 test shards and API coverage. Test jobs use a disposable
`gym_app_test` database, generate Prisma Client, apply the complete active
migration chain, seed exercise data, typecheck e2e sources and execute the suite.

To run the suite locally, start PostgreSQL and Redis and configure both
`TEST_DATABASE_URL` and `DATABASE_URL` to point to the **same disposable
local `*_test` database**. Set test-only JWT and application environment
variables using `apps/api/.env.test.example` as a reference.

**Important:** Prisma migrate/seed use `DATABASE_URL` and do not automatically
read `.env.test`. Verify the URL before applying migrations. Never run
`db:migrate:deploy` or `db:seed` against production during migration.

```sh
pnpm --filter @ovranto/api db:generate
pnpm --filter @ovranto/api db:migrate:deploy
pnpm --filter @ovranto/api db:seed
pnpm --filter @ovranto/api typecheck:e2e
pnpm --filter @ovranto/api test:e2e
```

## Safety

Do not deploy this API or apply schema migrations against production until staging
has validated API parity, database configuration, and rollback procedures.
The standalone `gym-api-nestjs` repository remains the operational source of truth.

## Migration provenance

The API source and tests were imported from commit
`79e53bc1b7a78bb3856ff2aeab2529559240521e` of
`sauron9521/gym-api-nestjs`. The Prisma migration history baseline is tested
separately by `test/migration-baseline.test.mjs`.

## Migration parity and cutover

All 302 source and 48 test paths from the recorded legacy commit were imported;
the original schema and historical migration hashes are archived in
migration provenance metadata. The frozen initial baseline and subsequent forward-only migrations are active;
legacy SQL migration files must **not** be applied to a new database.
Modified source/test blobs still require staging review.
The read-only [cutover audit](../../docs/audits/api-migration-audit.md) explicitly
lists remaining staging/rollback/approval blockers. **Production NO-GO:**
merging the repository audit does not transfer operational ownership.

For the fresh-schema migration rules, see the [baseline reset and verification guide](../../docs/database-baseline-reset.md).

## Signed GHCR staging rehearsal

The manual-only `staging-ghcr.yml` workflow verifies published runtime and
Prisma migration image digests, exercises health/auth/profile HTTP flows
against disposable PostgreSQL 17 and Redis 7, and tests migration replay
and same-digest restart. It does **not** deploy or approve production.
See [staging operator guide](../../docs/operations/staging-ghcr-monorepo.md).

## Source layout and aliases

HTTP adapters live under `src/interfaces/`, grouped by audience. Business
modules, cross-cutting policies, and infrastructure live under `src/core/`,
`src/common/`, and `src/infra/`.

Use `#interfaces/*`, `#core/*`, `#common/*`, and `#infra/*` for cross-boundary
imports. Alias specifiers omit the extension. Relative ESM imports within a
module use `.js`. Keep business imports at the provider's public contract or
explicit Nest module entrypoint. Root AppModule imports use relative ESM paths.
The retired `#src/*` alias is forbidden. Generated Prisma imports use `#prisma/*`.

## Module documentation

Start with the [NestJS API handbook](../../docs/api/README.md) for feature modules, HTTP route maps and contract ownership. The [API testing guide](../../docs/api/testing.md) describes unit, e2e and PostgreSQL integration checks. The [documentation index](../../docs/README.md) keeps the migration and operational runbooks discoverable.
