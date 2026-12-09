import 'reflect-metadata';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../src/common/config/env.schema.js';
import { PrismaService } from '../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { OutboxDispatchService } from '../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationWorkerAdmissionService } from '../../src/core/notifications/services/notification-worker-admission.service.js';
import { NotificationWorkerMetricsRegistry } from '../../src/common/http-metrics/notification-worker-metrics.registry.js';
import { OUTBOX_BATCH_LIMIT } from '../../src/core/notifications/domain/outbox-dispatch.policy.js';

function report(stage: string, details: Record<string, unknown> = {}) {
  return new Promise<void>((resolve, reject) => {
    process.send!({ stage, pid: process.pid, ...details }, (error) =>
      error ? reject(error) : resolve(),
    );
  });
}

function command(expected: string) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      process.off('message', receive);
      reject(new Error('Profile command timeout'));
    }, 15_000);
    function receive(message: unknown) {
      clearTimeout(timer);
      if (message === expected) resolve();
      else reject(new Error('Unexpected profile command'));
    }
    process.once('message', receive);
  });
}

// Explicit IPC-only synthetic worker. No HTTP, scheduler, SMTP or .env loading.
async function run() {
  const url = process.env.TEST_DATABASE_URL;
  const [ownerId, mode] = process.argv.slice(2);
  if (
    !process.send ||
    !process.connected ||
    process.env.NODE_ENV !== 'test' ||
    !url ||
    process.env.DATABASE_URL !== url ||
    !ownerId ||
    (mode !== 'split' && mode !== 'stress' && mode !== 'soak')
  )
    throw new Error('Invalid profile invocation');
  const db = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !['127.0.0.1', 'localhost'].includes(db.hostname) ||
    decodeURIComponent(db.pathname.slice(1)) !== 'bw_http_profile_test'
  )
    throw new Error('Expected dedicated loopback profile database');
  const config = new ConfigService<AppEnv, true>({
    DATABASE_URL: url,
    DATABASE_POOL_MAX: 2,
    NODE_ENV: 'test',
    NOTIFICATION_DISPATCH_ENABLED: true,
    NOTIFICATION_EMAIL_ENABLED: false,
    NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1,
  });
  const prisma = new PrismaService(config);
  const metrics = new NotificationWorkerMetricsRegistry();
  const repo = new OutboxDispatchRepository(prisma);
  const worker = new OutboxDispatchService(
    repo,
    config,
    new NotificationWorkerAdmissionService(config),
    metrics,
  );
  const batches = mode === 'soak' ? 60 : mode === 'stress' ? 40 : 10;
  const initial = 100;
  const total = mode === 'soak' ? 600 : mode === 'stress' ? 400 : 100;
  try {
    await prisma.onModuleInit();
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    if (
      owner.email !== 'bw-writer-' + ownerId + '@example.test' ||
      OUTBOX_BATCH_LIMIT * batches !== total ||
      (await prisma.outboxEvent.count()) !== initial ||
      (await prisma.outboxEvent.count({
        where: {
          actorUserId: ownerId,
          type: 'account.security.changed',
          status: 'PENDING',
        },
      })) !== initial
    )
      throw new Error('Expected exclusive synthetic backlog');
    let next = command('dispatch');
    const initialCpu = process.cpuUsage();
    await report('ready');
    for (let i = 0; i < batches; i++) {
      await next;
      const delay = monitorEventLoopDelay({ resolution: 10 });
      const rssBefore = process.memoryUsage().rss;
      const cpu = process.cpuUsage();
      delay.enable();
      const startMs = performance.now();
      try {
        await worker.dispatch();
      } finally {
        delay.disable();
      }
      const endMs = performance.now();
      const used = process.cpuUsage(cpu);
      const memory = process.memoryUsage();
      const rssAfter = memory.rss;
      const cumulativeCpu = process.cpuUsage(initialCpu);
      const health = worker.getHealth();
      if (
        health.completedBatches !== i + 1 ||
        health.failedBatches !== 0 ||
        !metrics
          .render()
          .includes(
            'gym_api_notification_outbox_results_total{outcome="processed"} ' +
              (i + 1) * OUTBOX_BATCH_LIMIT +
              '\n',
          )
      )
        throw new Error('Unexpected completed batch');
      next = command(i + 1 === batches ? 'close' : 'dispatch');
      await report('batch', {
        batch: i + 1,
        processed: (i + 1) * OUTBOX_BATCH_LIMIT,
        startEpochMs: performance.timeOrigin + startMs,
        endEpochMs: performance.timeOrigin + endMs,
        elapsedMs: endMs - startMs,
        cpuMs: (used.user + used.system) / 1000,
        sampledMaxRssBytes: Math.max(rssBefore, rssAfter),
        rssBytes: rssAfter,
        heapUsedBytes: memory.heapUsed,
        cumulativeCpuMs: (cumulativeCpu.user + cumulativeCpu.system) / 1000,
        eventLoopP99Ms: delay.count ? delay.percentile(99) / 1e6 : null,
      });
    }
    await next;
    if (
      (await prisma.outboxEvent.count()) !== total ||
      (await prisma.outboxEvent.count({
        where: {
          actorUserId: ownerId,
          type: 'account.security.changed',
          status: 'PROCESSED',
        },
      })) !== total
    )
      throw new Error('Unexpected final fixture state');
  } finally {
    worker.onModuleDestroy();
    await worker.beforeApplicationShutdown();
    await prisma.onApplicationShutdown();
  }
  await report('closed');
}

const parentDisconnected = () => process.exit(1);
try {
  process.once('disconnect', parentDisconnected);
  setTimeout(() => process.exit(1), process.argv[3] === 'soak' ? 120_000 : 80_000).unref();
  await run();
  process.off('disconnect', parentDisconnected);
  process.disconnect?.();
} catch {
  process.send?.({ stage: 'fixture-error', pid: process.pid });
  process.exitCode = 1;
  process.off('disconnect', parentDisconnected);
  process.disconnect?.();
}
