import 'reflect-metadata';
import { Module, ShutdownSignal } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { AppEnv } from '../../src/common/config/env.schema.js';
import { PrismaService } from '../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { NotificationRetentionRepository } from '../../src/core/notifications/repositories/notification-retention.repository.js';
import { OutboxDispatchService } from '../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationRetentionService } from '../../src/core/notifications/services/notification-retention.service.js';
import { NotificationWorkerAdmissionService } from '../../src/core/notifications/services/notification-worker-admission.service.js';

@Module({})
class DrainFixtureModule {}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function requireFixture(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

async function run() {
  const url = process.env.TEST_DATABASE_URL;
  const [firstId, secondId, ownerId] = process.argv.slice(2);
  requireFixture(
    process.send &&
      process.connected &&
      process.env.NODE_ENV === 'test' &&
      url &&
      process.env.DATABASE_URL === url &&
      firstId &&
      secondId &&
      firstId !== secondId &&
      ownerId,
    'Invalid fixture invocation',
  );
  const db = new URL(url);
  requireFixture(
    ['postgresql:', 'postgres:'].includes(db.protocol) &&
      ['127.0.0.1', 'localhost'].includes(db.hostname) &&
      decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test'),
    'Expected local disposable database',
  );

  // Test-only explicit provider values: no scheduler, HTTP, SMTP, production
  // composition, .env file or inherited enablement.
  const config = new ConfigService<AppEnv, true>({
    DATABASE_URL: url,
    DATABASE_POOL_MAX: 2,
    NODE_ENV: 'test',
    NOTIFICATION_DISPATCH_ENABLED: true,
    NOTIFICATION_EMAIL_ENABLED: false,
    NOTIFICATION_RETENTION_MODE: 'preview',
    NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1,
  });
  const prisma = new PrismaService(config);
  const repo = new OutboxDispatchRepository(prisma);
  const retentionRepo = new NotificationRetentionRepository(prisma);
  const admission = new NotificationWorkerAdmissionService(config);
  const outbox = new OutboxDispatchService(repo, config, admission);
  const retention = new NotificationRetentionService(retentionRepo, config, admission);
  const claimed = gate();
  const finish = gate();
  let claims = 0;
  let retentionRuns = 0;
  let committed = false;
  let disconnected = false;
  let queued: Promise<void> | undefined;
  const report = (stage: string, details: Record<string, unknown> = {}) =>
    new Promise<void>((resolve, reject) => {
      process.send!({ stage, pid: process.pid, ...details }, (error) =>
        error ? reject(error) : resolve(),
      );
    });

  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
  const rows = await prisma.outboxEvent.findMany({ where: { id: { in: [firstId, secondId] } } });
  requireFixture(
    owner.email === 'sigterm-' + ownerId + '@example.test' &&
      rows.length === 2 &&
      rows.every(
        (r) =>
          r.actorUserId === ownerId &&
          r.type === 'account.security.changed' &&
          r.status === 'PENDING',
      ),
    'Expected dedicated synthetic events',
  );
  const candidates = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM outbox_events
    WHERE (status = 'PENDING' AND available_at <= statement_timestamp())
      OR (status = 'PROCESSING' AND (lease_until IS NULL OR lease_until <= statement_timestamp()))
    ORDER BY available_at, id LIMIT 2
  `;
  requireFixture(
    candidates[0]?.id === firstId && candidates[1]?.id === secondId,
    'Unexpected first two claim candidates',
  );

  const claim = repo.claim.bind(repo);
  repo.claim = async () => {
    claims++;
    requireFixture(claims === 1, 'New claim attempted after shutdown');
    const next = await claim();
    requireFixture(next?.id === firstId && next.status === 'PROCESSING', 'Unexpected claim');
    return next;
  };
  const processClaim = repo.process.bind(repo);
  repo.process = async (claim) => {
    claimed.release();
    await finish.promise;
    const result = await processClaim(claim);
    requireFixture(result === 'processed', 'Expected durable completion');
    committed = true;
    return result;
  };
  retentionRepo.run = async () => {
    retentionRuns++;
    throw new Error('Queued retention must not execute');
  };

  const drain = outbox.beforeApplicationShutdown.bind(outbox);
  outbox.beforeApplicationShutdown = async (signal?: string) => {
    requireFixture(signal === 'SIGTERM', 'Expected Nest signal hook');
    await queued;
    // Both services must already have stopped admission during onModuleDestroy.
    await outbox.dispatch();
    await retention.cleanup();
    requireFixture(
      outbox.getHealth().phase === 'draining' &&
        retention.getHealth().phase === 'stopped' &&
        admission.snapshot().active === 1 &&
        admission.snapshot().waiting === 0 &&
        admission.telemetry().workers.retention.cancelled === 1 &&
        !committed &&
        !disconnected &&
        retentionRuns === 0 &&
        claims === 1,
      'Shutdown did not cancel waiting work and preserve active work',
    );
    await report('draining', { active: 1, waiting: 0, cancelled: 1, claims, retentionRuns });
    await drain();
  };
  const disconnect = prisma.onApplicationShutdown.bind(prisma);
  prisma.onApplicationShutdown = async () => {
    requireFixture(
      committed &&
        !disconnected &&
        claims === 1 &&
        retentionRuns === 0 &&
        admission.snapshot().active === 0 &&
        admission.snapshot().waiting === 0 &&
        outbox.getHealth().phase === 'stopped' &&
        outbox.getHealth().completedBatches === 1,
      'Pool closed before active batch completed',
    );
    const row = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: firstId } });
    requireFixture(
      row.status === 'PROCESSED' &&
        row.leaseUntil === null &&
        (await prisma.notification.count({ where: { eventId: firstId } })) === 1,
      'Expected durable effect before pool disconnect',
    );
    await disconnect();
    disconnected = true;
    await report('disconnected', { claims, retentionRuns, committed, disconnected });
  };

  const context = await NestFactory.createApplicationContext(
    {
      module: DrainFixtureModule,
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: OutboxDispatchService, useValue: outbox },
        { provide: NotificationRetentionService, useValue: retention },
      ],
    },
    { logger: false, abortOnError: false },
  );
  context.enableShutdownHooks([ShutdownSignal.SIGTERM]);
  process.on('message', (message) => {
    if (message === 'release' && outbox.getHealth().phase === 'draining') finish.release();
  });
  const batch = outbox.dispatch();
  await claimed.promise;
  queued = retention.cleanup();
  await Promise.resolve();
  requireFixture(
    admission.snapshot().active === 1 && admission.snapshot().waiting === 1,
    'Expected one active and one queued batch',
  );
  await report('ready', { active: 1, waiting: 1 });
  await batch;
  // Nest owns the termination path; do not call close() or exit here.
}

try {
  process.once('disconnect', () => process.exit(1));
  setTimeout(() => process.exit(1), 25_000).unref();
  await run();
} catch {
  // Fixed fixture diagnostics only, never emit raw database errors.
  process.send?.({ stage: 'fixture-error', pid: process.pid });
  process.exitCode = 1;
  process.disconnect?.();
}
