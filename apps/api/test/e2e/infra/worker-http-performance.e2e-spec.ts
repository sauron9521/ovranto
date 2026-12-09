import { fork } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { cpus, totalmem } from 'node:os';
import { PasswordHasher } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { SchedulerRegistry } from '@nestjs/schedule';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../../src/common/config/env.schema.js';
import { ApiOnlyModule } from '../../../src/api-only.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { OutboxDispatchService } from '../../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationWorkerAdmissionService } from '../../../src/core/notifications/services/notification-worker-admission.service.js';
import { NotificationWorkerMetricsRegistry } from '../../../src/common/http-metrics/notification-worker-metrics.registry.js';
import { recordMfaSecurityEvent } from '../../../src/core/authentication/services/record-mfa-security-event.js';
import { OUTBOX_BATCH_LIMIT } from '../../../src/core/notifications/domain/outbox-dispatch.policy.js';

const routes = ['/users/me', '/workouts?view=summary&limit=20'] as const;
const waves = 10;
const warmups = 2;
const backlog = 100;
const poolMax = 4;
const workerPoolMax = 2;
const due = new Date('2026-01-01T00:00:00Z');
const password = 'StrongPassword123!';

const stressPlan = [
  { name: 'baseline', waves: 10, concurrency: 4, concurrent: false, arrivals: 0, warmups: 2 },
  { name: 'ramp-low', waves: 5, concurrency: 4, concurrent: true, arrivals: 0, warmups: 0 },
  { name: 'ramp-medium', waves: 5, concurrency: 8, concurrent: true, arrivals: 0, warmups: 0 },
  { name: 'spike', waves: 10, concurrency: 32, concurrent: true, arrivals: 300, warmups: 0 },
  { name: 'recovery', waves: 10, concurrency: 16, concurrent: true, arrivals: 0, warmups: 0 },
  { name: 'catch-up', waves: 10, concurrency: 4, concurrent: true, arrivals: 0, warmups: 0 },
  { name: 'post-drain', waves: 10, concurrency: 4, concurrent: false, arrivals: 0, warmups: 0 },
] as const;

const soakCycleMs = 1000;
const soakPlan = [
  { name: 'baseline', waves: 10, concurrency: 4, concurrent: false, arrivals: 0, warmups: 2 },
  ...Array.from({ length: 5 }, (_, i) => ({
    name: 'steady-' + (i + 1),
    waves: 10,
    concurrency: 8,
    concurrent: true,
    arrivals: 100,
    warmups: 0,
  })),
  { name: 'drain', waves: 10, concurrency: 8, concurrent: true, arrivals: 0, warmups: 0 },
  { name: 'post-drain', waves: 10, concurrency: 4, concurrent: false, arrivals: 0, warmups: 0 },
];

function soakTotals() {
  let pending = backlog;
  let batches = 0;
  let requests = 0;
  for (const phase of soakPlan) {
    if (phase.arrivals !== 0 && phase.arrivals !== phase.waves * OUTBOX_BATCH_LIMIT)
      throw new Error('Invalid paced arrivals');
    for (let i = 0; i < phase.waves; i++) {
      pending += phase.arrivals / phase.waves;
      if (phase.concurrent) {
        pending -= OUTBOX_BATCH_LIMIT;
        batches++;
      }
      if (pending < 0 || pending > backlog || phase.concurrency > 8)
        throw new Error('Invalid bounded soak plan');
      requests += phase.concurrency;
    }
  }
  if (pending !== 0 || batches !== 60) throw new Error('Soak plan must drain the fixture');
  return {
    batches,
    events: batches * OUTBOX_BATCH_LIMIT,
    requests,
    minPacedMs: batches * soakCycleMs,
  };
}

function stressTotals() {
  let pending = backlog;
  let batches = 0;
  let requests = 0;
  for (const phase of stressPlan) {
    pending += phase.arrivals;
    if (phase.concurrent) {
      batches += phase.waves;
      pending -= phase.waves * OUTBOX_BATCH_LIMIT;
    }
    if (
      pending < 0 ||
      phase.concurrency < 2 ||
      phase.concurrency > 32 ||
      phase.concurrency % routes.length !== 0
    )
      throw new Error('Invalid bounded stress plan');
    requests += phase.waves * phase.concurrency;
  }
  if (pending !== 0 || batches !== 40) throw new Error('Stress plan must drain the fixture');
  return { batches, events: batches * OUTBOX_BATCH_LIMIT, requests };
}

function databaseUrl(env = process.env) {
  const url = env.TEST_DATABASE_URL;
  if (env.NODE_ENV !== 'test' || !url || env.DATABASE_URL !== url)
    throw new Error('Worker HTTP profile requires identical explicit test URLs');
  const parsed = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    !['127.0.0.1', 'localhost'].includes(parsed.hostname) ||
    decodeURIComponent(parsed.pathname.slice(1)) !== 'bw_http_profile_test' ||
    env.NOTIFICATION_DISPATCH_ENABLED !== 'false' ||
    env.NOTIFICATION_EMAIL_ENABLED !== 'false' ||
    env.NOTIFICATION_RETENTION_MODE !== 'off' ||
    env.SMTP_URL ||
    env.REDIS_URL ||
    env.TEST_REDIS_URL ||
    env.DATABASE_POOL_MAX !== String(poolMax)
  )
    throw new Error(
      'Requires dedicated loopback fixture, fixed API pool, disabled jobs, Redis and SMTP',
    );
  return url;
}

function distribution(values: number[]) {
  if (values.length === 0 || values.some((n) => !Number.isFinite(n) || n < 0))
    throw new Error('Invalid timing samples');
  const ordered = [...values].sort((a, b) => a - b);
  const rank = (p: number) => ordered[Math.ceil(p * ordered.length) - 1]!;
  return {
    samples: ordered.length,
    p50: rank(0.5),
    p95: rank(0.95),
    p99: rank(0.99),
    max: ordered.at(-1)!,
  };
}

type Batch = {
  startEpochMs: number;
  endEpochMs: number;
  elapsedMs: number;
  cpuMs: number;
  sampledMaxRssBytes: number;
  heapUsedBytes: number;
  rssBytes: number;
  cumulativeCpuMs: number;
  eventLoopP99Ms: number | null;
};

function positiveOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return Math.min(aEnd, bEnd) > Math.max(aStart, bStart);
}

function splitWorker(url: string, writer: string, mode: 'split' | 'stress' | 'soak') {
  const batches =
    mode === 'soak' ? soakTotals().batches : mode === 'stress' ? stressTotals().batches : waves;
  const child = fork(
    fileURLToPath(new URL('../../support/worker-http-profile.fixture.ts', import.meta.url)),
    [writer, mode],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      execArgv: ['--import', 'tsx'],
      env: { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  );
  const messages: Array<Record<string, unknown>> = [];
  let spawnFailed = false;
  let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  child.on('message', (message) => messages.push(message as Record<string, unknown>));
  child.once('error', () => {
    spawnFailed = true;
  });
  const closed = new Promise<void>((resolve) =>
    child.once('close', (code, signal) => {
      exit = { code, signal };
      resolve();
    }),
  );
  async function wait(index: number, stage: string) {
    await vi.waitFor(
      () => {
        expect(spawnFailed).toBe(false);
        expect(messages[index]).toMatchObject({ stage, pid: child.pid });
      },
      { timeout: 8_000, interval: 5 },
    );
    return messages[index]!;
  }
  function send(message: string) {
    return new Promise<void>((resolve, reject) =>
      child.send(message, (error) => (error ? reject(error) : resolve())),
    );
  }
  return {
    async ready() {
      expect(typeof child.pid).toBe('number');
      expect(child.pid).not.toBe(process.pid);
      await wait(0, 'ready');
    },
    async dispatch(batch: number): Promise<Batch> {
      await send('dispatch');
      const m = await wait(batch, 'batch');
      expect(m).toMatchObject({ batch, processed: batch * OUTBOX_BATCH_LIMIT });
      for (const k of [
        'startEpochMs',
        'endEpochMs',
        'elapsedMs',
        'cpuMs',
        'sampledMaxRssBytes',
        'heapUsedBytes',
        'rssBytes',
        'cumulativeCpuMs',
      ] as const)
        if (typeof m[k] !== 'number' || !Number.isFinite(m[k]) || m[k] <= 0)
          throw new Error('Invalid worker batch observation');
      if (
        m.eventLoopP99Ms !== null &&
        (typeof m.eventLoopP99Ms !== 'number' ||
          !Number.isFinite(m.eventLoopP99Ms) ||
          m.eventLoopP99Ms < 0)
      )
        throw new Error('Invalid worker event loop observation');
      const report = m as unknown as Batch;
      expect(report.endEpochMs).toBeGreaterThan(report.startEpochMs);
      expect(Math.abs(report.endEpochMs - report.startEpochMs - report.elapsedMs)).toBeLessThan(
        0.01,
      );
      return report;
    },
    async close() {
      await send('close');
      await wait(batches + 1, 'closed');
      await vi.waitFor(() => expect(exit).toEqual({ code: 0, signal: null }), { timeout: 8_000 });
      expect(messages).toHaveLength(batches + 2);
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    },
  };
}

describe('Worker HTTP diagnostic report helpers', () => {
  it('rejects unsafe or active benchmark configurations before opening a pool', () => {
    const url = 'postgresql://fixture:fixture@127.0.0.1/bw_http_profile_test';
    const env = {
      NODE_ENV: 'test',
      DATABASE_URL: url,
      TEST_DATABASE_URL: url,
      NOTIFICATION_DISPATCH_ENABLED: 'false',
      NOTIFICATION_EMAIL_ENABLED: 'false',
      NOTIFICATION_RETENTION_MODE: 'off',
      DATABASE_POOL_MAX: '4',
    };
    expect(databaseUrl(env)).toBe(url);
    for (const override of [
      { NODE_ENV: 'production' },
      { DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/other_test' },
      { NOTIFICATION_DISPATCH_ENABLED: 'true' },
      { NOTIFICATION_EMAIL_ENABLED: 'true' },
      { NOTIFICATION_RETENTION_MODE: 'preview' },
      { SMTP_URL: 'smtp://127.0.0.1:25' },
      { REDIS_URL: 'redis://127.0.0.1:6379' },
      { TEST_REDIS_URL: 'redis://127.0.0.1:6379' },
      { DATABASE_POOL_MAX: '10' },
      {
        DATABASE_URL: url.replace('127.0.0.1', 'example.test'),
        TEST_DATABASE_URL: url.replace('127.0.0.1', 'example.test'),
      },
      {
        DATABASE_URL: url.replace('bw_http_profile_test', 'other_test'),
        TEST_DATABASE_URL: url.replace('bw_http_profile_test', 'other_test'),
      },
    ])
      expect(() => databaseUrl({ ...env, ...override })).toThrow();
  });

  it('bounds the fixed stress plan, injects the backlog only at spike and drains it', () => {
    expect(stressTotals()).toEqual({ batches: 40, events: 400, requests: 660 });
    expect(stressPlan.filter((p) => p.arrivals > 0).map((p) => p.name)).toEqual(['spike']);
    expect(stressPlan.at(-1)).toMatchObject({
      name: 'post-drain',
      concurrency: 4,
      concurrent: false,
    });
  });

  it('bounds paced soak arrivals and drain with an explicit minimum cycle duration', () => {
    expect(soakTotals()).toEqual({ batches: 60, events: 600, requests: 560, minPacedMs: 60_000 });
    expect(soakPlan.filter((p) => p.arrivals > 0)).toHaveLength(5);
    expect(soakPlan.at(-2)).toMatchObject({ name: 'drain', arrivals: 0, concurrent: true });
  });

  it('counts only positive overlap of observed execution intervals', () => {
    expect(positiveOverlap(1, 5, 3, 7)).toBe(true);
    expect(positiveOverlap(1, 5, 5, 7)).toBe(false);
    expect(positiveOverlap(5, 7, 1, 4)).toBe(false);
  });

  it('uses nearest rank, preserves input and rejects missing/nonfinite observations', () => {
    const input = [4, 2, 1, 3];
    expect(distribution(input)).toEqual({ samples: 4, p50: 2, p95: 4, p99: 4, max: 4 });
    expect(input).toEqual([4, 2, 1, 3]);
    expect(() => distribution([])).toThrow();
    expect(() => distribution([Infinity])).toThrow();
  });
});

describe.runIf(['1', 'split', 'stress', 'soak'].includes(process.env.BW_HTTP_PROFILE ?? ''))(
  'Local HTTP and Outbox contention diagnostic (BW-R08)',
  () => {
    it(
      'measures identical authenticated read waves with and without a draining synthetic backlog',
      async () => {
        const url = databaseUrl();
        const stress = process.env.BW_HTTP_PROFILE === 'stress';
        const soak = process.env.BW_HTTP_PROFILE === 'soak';
        const observedQueue = stress || soak;
        const split = observedQueue || process.env.BW_HTTP_PROFILE === 'split';
        const totalEvents = soak ? soakTotals().events : stress ? stressTotals().events : backlog;
        const plan = soak
          ? soakPlan
          : stress
            ? stressPlan
            : [false, true].map((concurrent) => ({
                name: concurrent ? 'with-outbox' : 'baseline',
                waves,
                concurrency: 4,
                concurrent,
                arrivals: 0,
                warmups,
              }));
        let child: ReturnType<typeof splitWorker> | undefined;
        const control = new PrismaService(
          new ConfigService<AppEnv, true>({ DATABASE_URL: url, DATABASE_POOL_MAX: workerPoolMax }),
        );
        const reader = randomUUID();
        const writer = randomUUID();
        const owners = [reader, writer];
        let app: INestApplication | undefined;
        const workerMetrics = new NotificationWorkerMetricsRegistry();
        const config = new ConfigService<AppEnv, true>({
          DATABASE_URL: url,
          DATABASE_POOL_MAX: workerPoolMax,
          NODE_ENV: 'test',
          NOTIFICATION_DISPATCH_ENABLED: true,
          NOTIFICATION_EMAIL_ENABLED: false,
          NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1,
        });
        const worker = new OutboxDispatchService(
          new OutboxDispatchRepository(control),
          config,
          new NotificationWorkerAdmissionService(config),
          workerMetrics,
        );
        await control.onModuleInit();
        try {
          // Reject a reused database before any fixture writes or worker dispatch.
          expect(await control.outboxEvent.count()).toBe(0);
          const module = await Test.createTestingModule({
            imports: [await ApiOnlyModule.forCompositionCheck()],
          })
            .overrideProvider(ThrottlerGuard)
            .useValue({ canActivate: () => true })
            .compile();
          app = module.createNestApplication({ logger: false });
          app.useGlobalPipes(new StandardSchemaValidationPipe());
          await app.listen(0, '127.0.0.1');
          for (const job of app.get(SchedulerRegistry).getCronJobs().values()) await job.stop();
          expect(app.get(ConfigService).get('DATABASE_POOL_MAX')).toBe(poolMax);
          expect(OUTBOX_BATCH_LIMIT * waves).toBe(backlog);
          const hash = await app.get(PasswordHasher).hash(password);
          const email = 'bw-reader-' + reader + '@example.test';
          await control.user.createMany({
            data: [
              { id: reader, email, passwordHash: hash, emailVerified: true, role: 'ATHLETE' },
              {
                id: writer,
                email: 'bw-writer-' + writer + '@example.test',
                passwordHash: hash,
                emailVerified: true,
                role: 'ATHLETE',
              },
            ],
          });
          await control.workout.createMany({
            data: Array.from({ length: 128 }, (_, i) => ({
              title: 'Synthetic workout ' + i,
              athleteId: reader,
              createdById: reader,
              status: 'PLANNED' as const,
              createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
            })),
          });
          const enqueue = async (amount: number) => {
            if (amount % OUTBOX_BATCH_LIMIT !== 0 || amount > 300 || amount <= 0)
              throw new Error('Unexpected synthetic arrival count');
            for (let i = 0; i < amount / OUTBOX_BATCH_LIMIT; i++) {
              await control.$transaction(async (tx) => {
                for (let j = 0; j < OUTBOX_BATCH_LIMIT; j++)
                  await recordMfaSecurityEvent(tx, writer, 'FIRST_TOTP_CONFIRMED');
              });
            }
            // Stress uses each arrival's natural publisher availability timestamp;
            // keep the original fixed-date fixture only for the short profiles.
            if (!observedQueue)
              await control.outboxEvent.updateMany({
                where: { actorUserId: writer, status: 'PENDING' },
                data: { availableAt: due },
              });
          };
          await enqueue(backlog);
          expect(
            await control.outboxEvent.count({ where: { actorUserId: writer, status: 'PENDING' } }),
          ).toBe(backlog);
          const client = request(app.getHttpServer());
          const login = await client
            .post('/auth/login')
            .send({ email, password })
            .timeout({ deadline: 10_000 });
          expect(login.status).toBe(200);
          const header = login.headers['set-cookie'] as string[] | string | undefined;
          const cookie = (Array.isArray(header) ? header : [header])
            .find((v) => v?.startsWith('__Host-sid='))
            ?.split(';')[0];
          if (!cookie) throw new Error('Missing synthetic session');
          if (split) {
            child = splitWorker(url, writer, soak ? 'soak' : stress ? 'stress' : 'split');
            await child.ready();
          }
          const bodies = new Map<string, unknown>();
          const read = async (path: string) => {
            const start = performance.now();
            const response = await client
              .get(path)
              .set('Cookie', cookie)
              .timeout({ deadline: 10_000 });
            const elapsed = performance.now() - start;
            // Do not print response contents or cookie in assertion diagnostics.
            if (response.status !== 200)
              throw new Error('Unexpected profile HTTP status ' + response.status);
            if (
              bodies.has(path) &&
              JSON.stringify(bodies.get(path)) !== JSON.stringify(response.body)
            )
              throw new Error('Profile response parity mismatch');
            bodies.set(path, response.body);
            return { path, elapsed };
          };
          const wave = async (concurrency: number) => {
            const results = await Promise.allSettled(
              Array.from({ length: concurrency }, (_, i) => read(routes[i % routes.length]!)),
            );
            return results.map((r) => {
              if (r.status === 'rejected') throw r.reason;
              return r.value;
            });
          };
          const count = () =>
            control.outboxEvent.count({ where: { actorUserId: writer, status: 'PROCESSED' } });
          const queueSnapshot = async () => {
            const [snapshot] = await control.$queryRaw<
              { pending: number; oldestDueMs: number | null }[]
            >`
            SELECT count(*)::int AS pending,
              (EXTRACT(EPOCH FROM (statement_timestamp() - min(available_at))) * 1000)::double precision AS "oldestDueMs"
            FROM outbox_events
            WHERE actor_user_id = ${writer} AND status = 'PENDING' AND available_at <= statement_timestamp()
          `;
            if (
              !snapshot ||
              snapshot.pending < 0 ||
              (snapshot.pending === 0
                ? snapshot.oldestDueMs !== null
                : snapshot.oldestDueMs === null ||
                  !Number.isFinite(snapshot.oldestDueMs) ||
                  snapshot.oldestDueMs < 0)
            )
              throw new Error('Invalid queue observation');
            return snapshot;
          };
          let expectedProcessed = 0;
          let expectedArrivals = backlog;
          const phases = [];
          for (const phase of plan) {
            const { concurrent } = phase;
            const pendingBeforeArrival = observedQueue ? await queueSnapshot() : null;
            const arrivalStart = performance.now();
            if (!soak && phase.arrivals) await enqueue(phase.arrivals);
            let arrivalMs = !soak && phase.arrivals ? performance.now() - arrivalStart : 0;
            if (!soak) expectedArrivals += phase.arrivals;
            const queueBefore = observedQueue ? await queueSnapshot() : null;
            if (queueBefore) expect(queueBefore.pending).toBe(expectedArrivals - expectedProcessed);
            const processedBefore = expectedProcessed;
            for (let i = 0; i < phase.warmups; i++) await wave(phase.concurrency);
            const samples: { path: string; elapsed: number }[] = [];
            const batchMs: number[] = [];
            const childBatches: Batch[] = [];
            const rss = [process.memoryUsage().rss];
            const resourceSamples: Array<{
              cycle: number;
              parentRssBytes: number;
              parentHeapUsedBytes: number;
              workerRssBytes: number;
              workerHeapUsedBytes: number;
              workerCumulativeCpuMs: number;
              sessions: number;
              lockWaiters: number;
              pending: number;
              oldestDueMs: number | null;
            }> = [];
            let cycleOverruns = 0;
            const sessions: number[] = [];
            const lockWaiters: number[] = [];
            const delay = monitorEventLoopDelay({ resolution: 10 });
            let overlaps = 0;
            let workerElapsedMs = 0;
            const start = performance.now();
            const cpu = process.cpuUsage();
            delay.enable();
            try {
              for (let i = 0; i < phase.waves; i++) {
                const cycleStart = performance.now();
                if (soak && phase.arrivals) {
                  await enqueue(OUTBOX_BATCH_LIMIT);
                  expectedArrivals += OUTBOX_BATCH_LIMIT;
                  arrivalMs += performance.now() - cycleStart;
                }
                const started = performance.now();
                let ended = started;
                const work = concurrent
                  ? child
                    ? child.dispatch(expectedProcessed / OUTBOX_BATCH_LIMIT + 1).then((batch) => {
                        childBatches.push(batch);
                        batchMs.push(batch.elapsedMs);
                      })
                    : worker.dispatch().then(() => {
                        ended = performance.now();
                        batchMs.push(ended - started);
                        expect(worker.getHealth().lastOutcome).toBe('completed');
                      })
                  : Promise.resolve();
                const httpStart = performance.now();
                const http = wave(phase.concurrency).then((values) => {
                  samples.push(...values);
                  const httpEnd = performance.now();
                  return httpEnd;
                });
                const results = await Promise.allSettled([work, http]);
                if (results[0].status === 'rejected' || results[1].status === 'rejected')
                  throw new Error('Diagnostic wave failed');
                if (concurrent) {
                  if (child) {
                    const batch = childBatches.at(-1)!;
                    workerElapsedMs += batch.elapsedMs;
                    if (
                      positiveOverlap(
                        batch.startEpochMs,
                        batch.endEpochMs,
                        performance.timeOrigin + httpStart,
                        performance.timeOrigin + results[1].value,
                      )
                    )
                      overlaps++;
                  } else {
                    workerElapsedMs += ended - started;
                    if (Math.min(ended, results[1].value) > httpStart) overlaps++;
                  }
                }
                const [activity] = await control.$queryRaw<
                  { sessions: number; lockWaiters: number }[]
                >`
              SELECT count(*)::int AS sessions,
                count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS "lockWaiters"
              FROM pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend'
            `;
                sessions.push(activity!.sessions);
                lockWaiters.push(activity!.lockWaiters);
                rss.push(process.memoryUsage().rss);
                if (concurrent) expectedProcessed += OUTBOX_BATCH_LIMIT;
                expect(await count()).toBe(expectedProcessed);
                if (soak && concurrent) {
                  const queue = await queueSnapshot();
                  expect(queue.pending).toBe(expectedArrivals - expectedProcessed);
                  const batch = childBatches.at(-1)!;
                  const memory = process.memoryUsage();
                  resourceSamples.push({
                    cycle: expectedProcessed / OUTBOX_BATCH_LIMIT,
                    parentRssBytes: memory.rss,
                    parentHeapUsedBytes: memory.heapUsed,
                    workerRssBytes: batch.rssBytes,
                    workerHeapUsedBytes: batch.heapUsedBytes,
                    workerCumulativeCpuMs: batch.cumulativeCpuMs,
                    sessions: activity!.sessions,
                    lockWaiters: activity!.lockWaiters,
                    ...queue,
                  });
                  const remaining = soakCycleMs - (performance.now() - cycleStart);
                  if (remaining > 0) await sleep(Math.ceil(remaining));
                  else cycleOverruns++;
                }
              }
            } finally {
              delay.disable();
            }
            const elapsedMs = performance.now() - start;
            const cpuUsed = process.cpuUsage(cpu);
            const processed = (await count()) - processedBefore;
            const queueAfter = observedQueue ? await queueSnapshot() : null;
            if (soak && concurrent) {
              expect(resourceSamples).toHaveLength(phase.waves);
              expect(elapsedMs).toBeGreaterThanOrEqual(phase.waves * soakCycleMs - 10);
            }
            if (queueAfter) expect(queueAfter.pending).toBe(expectedArrivals - expectedProcessed);
            expect(samples).toHaveLength(phase.waves * phase.concurrency);
            if (concurrent) {
              if (child) expect(overlaps).toBeGreaterThan(0);
              else expect(overlaps).toBe(phase.waves);
            }
            phases.push({
              name: phase.name,
              ...(observedQueue
                ? {
                    concurrency: phase.concurrency,
                    waves: phase.waves,
                    arrivals: phase.arrivals,
                    arrivalMs,
                    pendingBeforeArrival,
                    queueBefore,
                    queueAfter,
                    cumulativeProcessed: expectedProcessed,
                  }
                : {}),
              ...(soak
                ? {
                    cycleOverruns,
                    resourceSamples,
                    processedPerWallSecond: (processed * 1000) / elapsedMs,
                  }
                : {}),
              http: routes.map((path) => ({
                path,
                latencyMs: distribution(
                  samples.filter((s) => s.path === path).map((s) => s.elapsed),
                ),
              })),
              elapsedMs,
              errors: 0,
              processed,
              overlappingWaves: overlaps,
              batchLatencyMs: batchMs.length ? distribution(batchMs) : null,
              workerActiveMs: workerElapsedMs,
              processedPerActiveSecond:
                workerElapsedMs > 0 ? (processed * 1000) / workerElapsedMs : null,
              process: {
                cpuMs: (cpuUsed.user + cpuUsed.system) / 1000,
                sampledMaxRssBytes: Math.max(...rss),
                eventLoopP99Ms: delay.count ? delay.percentile(99) / 1e6 : null,
              },
              ...(split
                ? {
                    workerProcess: childBatches.length
                      ? {
                          batchCpuMs: childBatches.reduce((sum, b) => sum + b.cpuMs, 0),
                          sampledMaxRssBytes: Math.max(
                            ...childBatches.map((b) => b.sampledMaxRssBytes),
                          ),
                          maxObservedBatchEventLoopP99Ms: childBatches.some(
                            (b) => b.eventLoopP99Ms !== null,
                          )
                            ? Math.max(
                                ...childBatches.flatMap((b) =>
                                  b.eventLoopP99Ms === null ? [] : [b.eventLoopP99Ms],
                                ),
                              )
                            : null,
                        }
                      : null,
                  }
                : {}),
              database: {
                sampledMaxSessions: Math.max(...sessions),
                sampledMaxLockWaiters: Math.max(...lockWaiters),
              },
            });
          }
          const events = await control.outboxEvent.findMany({
            where: { actorUserId: writer },
            select: { id: true, status: true, attemptCount: true, leaseUntil: true },
          });
          expect(events).toHaveLength(totalEvents);
          expect(expectedProcessed).toBe(totalEvents);
          for (const event of events) {
            expect(event).toMatchObject({ status: 'PROCESSED', attemptCount: 1, leaseUntil: null });
            expect(
              await control.notification.count({
                where: { eventId: event.id, recipientId: writer },
              }),
            ).toBe(1);
          }
          expect(
            await control.notificationDelivery.count({
              where: { notification: { recipientId: writer } },
            }),
          ).toBe(0);
          if (child) await child.close();
          else {
            expect(worker.getHealth()).toMatchObject({ completedBatches: waves, failedBatches: 0 });
            expect(workerMetrics.render()).toContain(
              'gym_api_notification_outbox_results_total{outcome="processed"} 100\n',
            );
          }
          const [server] = await control.$queryRaw<
            { version: string }[]
          >`SELECT current_setting('server_version') AS version`;
          console.log(
            'OVRANTO_WORKER_HTTP_PROFILE ' +
              JSON.stringify({
                schemaVersion: 1,
                fixture: soak
                  ? 'outbox-http-soak-v1'
                  : stress
                    ? 'outbox-http-stress-v1'
                    : split
                      ? 'outbox-http-split-v1'
                      : 'outbox-http-local-v1',
                node: process.version,
                postgres: server!.version,
                hardware: { logicalCpuCount: cpus().length, memoryBytes: totalmem() },
                settings: {
                  ...(observedQueue
                    ? {
                        plan: soak ? soakPlan : stressPlan,
                        initialBacklog: backlog,
                        totalEvents,
                        measuredRequests: soak ? soakTotals().requests : stressTotals().requests,
                        ...(soak
                          ? { cycleMs: soakCycleMs, minPacedMs: soakTotals().minPacedMs }
                          : {}),
                      }
                    : { waves, warmups, httpConcurrency: 4, backlog }),
                  apiPoolMax: poolMax,
                  workerPoolMax,
                  ...(split ? { observerPoolMax: workerPoolMax } : {}),
                  batchLimit: OUTBOX_BATCH_LIMIT,
                },
                phases,
              }),
          );
        } finally {
          try {
            await child?.stop();
            worker.onModuleDestroy();
            await worker.beforeApplicationShutdown();
            await app?.close();
            await control.notification.deleteMany({ where: { recipientId: writer } });
            await control.outboxEvent.deleteMany({ where: { actorUserId: writer } });
            await control.mfaLifecycleAudit.deleteMany({ where: { userId: writer } });
            await control.workout.deleteMany({ where: { athleteId: reader } });
            await control.user.deleteMany({ where: { id: { in: owners } } });
          } finally {
            await control.onApplicationShutdown();
          }
        }
      },
      process.env.BW_HTTP_PROFILE === 'soak' ? 150_000 : 90_000,
    );
  },
);
