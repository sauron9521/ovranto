# CLA13 — Background worker and queue adoption evaluation

**Baseline:** [main 02628741](https://github.com/sauron9521/ovranto/commit/026287414fbafdb02dfcbd9d209e756f7832b2c5), 2026-12-07, after cumulative CLA10–CLA12 #1505 and Admin #1502.

**Recommendation:** retain PostgreSQL outbox for Beta. Prepare a separate process in the existing API codebase only when the remaining runtime evidence and owner decision justify it. Defer queue engine installation. This is a dated source and documentation review, not a new strategy or runtime approval.

## Source inventory and existing invariants

The approved [BW01–BW10 strategy](../product-strategy/background-workers-strategy-v1.md) remains authoritative. ABI08 (#909) is closed and the single-instance baseline decision is recorded in [AAR15.9](architecture-governance-acceptance-reconciliation-2026-12-02.md). Neither decision is approval to enable workers. No separate worker application or queue dependency was found in the inspected workspace manifests and lockfile.

| Component          | Current implementation and ownership                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atomic publication | Notifications transaction-local publisher, versioned payload and immutable event key                                                                                            |
| Outbox processing  | Nest cron every 15 seconds; sequential maximum 10 claims per tick, PostgreSQL SKIP LOCKED, 30-second lease, five attempts, 10-second process transaction timeout                |
| Logical effects    | Re-read domain state and eligibility; fenced attempt and lease; atomic Inbox and completion; existing uniqueness and retention markers                                          |
| Retry              | Equal jitter, initial ceiling 5 seconds, cap 60 seconds; bounded attempts and dead-letter status                                                                                |
| Optional email     | Separate delivery state; maximum five per tick, 30-second lease, 20-second send budget, 24-hour expiry, five attempts; abandoned or ambiguous sends become UNKNOWN              |
| Maintenance        | Notification retention every 15 minutes; Auth cleanup at 03:00 and avatar cleanup at 04:00 Europe/Kyiv; keep their own ownership and overlap/lock policies                      |
| Telemetry          | Existing NotificationWorkerMetricsModule, queue snapshots and HTTP metrics; preserve bounded counts, freshness and privacy                                                      |
| Composition        | NotificationsModule currently includes scheduled providers and Inbox/settings services; AppModule owns ScheduleModule, HTTP infrastructure, configuration, Prisma and auth/mail |

The default dispatch/email flags remain false and retention defaults to off. Source defaults do not establish deployed values. Canonical Auth mail is not the optional notification email channel. The dispatcher stops claiming on destruction; Prisma closes on application shutdown. This is not proof that a dedicated process drains correctly under SIGTERM or SIGKILL.

The current outbox loop permits at most 10 claims per completed 15-second tick per instance. Under ideal short, non-overlapping ticks that is an illustrative ceiling of 40 claims/minute, not measured capacity or successful notification throughput. Slow transactions, retries and skipped ticks reduce it. Email is a separate loop with different work costs. Do not use these arithmetic bounds as SLOs.

## Queue candidate comparison

Upstream documentation reviewed 2026-12-07; exact package pins, installed compatibility, licenses/advisories and runtime parity remain unverified. The PostgreSQL backend described by BullMQ v6 is an additional candidate, not a claim that its Nest integration supports our stack without changes.

| Candidate                                           | Potential benefit                                                                    | Residual cost / risk                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Existing PostgreSQL + Nest scheduling               | Existing atomic publisher, leases, fences, durable state and test coverage           | Polling latency, SQL/pool contention and bounded throughput require measurement                                               |
| Dedicated Nest application context, same PostgreSQL | Independent resource and failure isolation without a new queue engine                | Role-specific composition, health, drain, pool budget and schedule ownership                                                  |
| BullMQ Redis backend                                | Standard scheduling, retries, concurrency, priorities and worker primitives          | Cross-store handoff, separate queue Redis, durability, connection/memory budget, reconciliation and recovery                  |
| BullMQ PostgreSQL backend                           | Same documented queue API on PostgreSQL; no separate Redis required for this backend | Library schema/migrations, feature parity, transaction integration, PostgreSQL load and Nest adapter compatibility need proof |
| pg-boss                                             | PostgreSQL-native queue; documented transactional ORM adapters                       | Additional schema/maintenance, connection budget, exact Prisma transaction integration and support review                     |

References: [NestJS queues](https://docs.nestjs.com/techniques/queues), [BullMQ PostgreSQL backend](https://docs.bullmq.io/guide/postgresql), [BullMQ production guidance](https://docs.bullmq.io/guide/going-to-production), [BullMQ job IDs](https://docs.bullmq.io/guide/jobs/job-ids), [pg-boss adapters](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md).

BullMQ retries or stalled-job recovery cannot replace OVRANTO's authoritative authorization, transactional publication, durable deduplication, delivery state or UNKNOWN policy. A removed queue job ID no longer prevents duplicate admission. Redis enqueue and PostgreSQL acknowledgment are not one transaction. Even a PostgreSQL-backed library must demonstrate use of the actual business transaction and compatible migration ownership; sharing a database is insufficient.

If Redis is selected later, keep queue Redis separate from security/rate-limit Redis, bounded memory with noeviction, private access and recovery proof. A backend library must not introduce runtime DDL with privileged credentials in production; inspect supported migration and role controls before any pilot.

## Recommended Worker Foundation

Follow BW03 rather than introduce apps/worker or a universal shared jobs package:

1. Preserve the current combined API behavior. First inventory scheduled providers and extract only the necessary composition boundaries in apps/api, with no new queue dependency.
2. Propose a minimal worker entrypoint using NestFactory.createApplicationContext, explicit worker-role configuration and only required providers. Do not import the HTTP AppModule or inadvertently activate Auth/avatar schedules. Keep feature-owned handlers in their existing modules.
3. Reuse one immutable runtime image with role-specific commands, least-privilege config and health/heartbeat contract. No public ingress; do not reuse an HTTP health check for a non-HTTP process.
4. Test API/worker role exclusivity, flag defaults, shutdown admission stop, bounded completion, lease recovery, stale fences, consent/expiry and unknown external outcomes.
5. Evaluate independent process load and DB budget before deployment: default Prisma maximum is 10 per process, so two default pools alone allow up to 20 connections, excluding dedicated advisory locks, migrations, other clients and rollout overlap. This is a sizing illustration, not an approved worker allocation.

Do not add Redis infrastructure, enable notification flags, move canonical security mail, or remove existing guards as part of CLA13.

## Evidence and conditional benchmark

Existing integration source covers concurrent publisher deduplication, rollback and immutable conflict; outbox claim contention, stale completion/retry, rollback, retry exhaustion and revoked accounts; delivery claims, current consent, expiry and ambiguous outcomes; optional email through a synthetic SMTP sink; bounded metrics. These test files are not proof of independent process termination/restart.

Fresh local evidence: frozen offline install, generated Prisma Client and 74 unit tests across outbox dispatch/publisher, notification email and environment validation passed. No new package installed; no real DB integration, queue benchmark, production fault or staging activation performed for this evaluation.

Use existing #313/#922/#923 and #569 for a controlled isolated comparison before requesting a library pilot:

- Baseline A: current PostgreSQL dispatcher; B: tuned PostgreSQL and separate worker process; C: separately approved synthetic noncritical queue candidate only if B leaves a measured bottleneck.
- Pin revisions, workload, resources, seed and data identity. Use disposable PostgreSQL/Redis, synthetic identities and a local sink, no external sends. Compare repeated cold/warm steady, burst, recovery and mixed HTTP/worker samples.
- Measure p95 due lag, oldest due age, accepted/completed rates, retry amplification, HTTP p95/p99/error rate, DB pool wait/locks/CPU, process CPU/RSS and event-loop delay. BW06's 60-second p95 lag and five-minute oldest due age are investigation hypotheses only.
- Inject controlled termination before/after claim and commit, stale completion, database/queue interruption, duplicate admission, retention/replay, and ambiguous send acknowledgment. Assert logical effects and authoritative persisted states, not only queue completion.
- Record costs, migration/rollback and dependency/security evidence. Require no lost committed events, no duplicate logical effects, bounded recovery, no unauthorized delivery and a measurable benefit at comparable resource limits before proposing adoption.

## Handoff and decision

#568, #569, #579, #922 and #923 are open on review; #909 and #711 are closed. The residual acceptance belongs to those existing issues. The closed library-first issue approved a bounded list that did not include BullMQ. Do not reopen or close issues through this document.

**NO-GO for queue engine installation or worker rollout now.** Prefer the existing PostgreSQL implementation and the next evidence-driven composition/independent-process slice under BW-R04/R07. Reassess queue candidates after staging workload and failure evidence. No automatic Beta or production gate change, dependency, schema, infrastructure or runtime modification.
