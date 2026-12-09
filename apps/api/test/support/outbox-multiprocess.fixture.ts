import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../src/common/config/env.schema.js';
import { PrismaService } from '../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../src/core/notifications/repositories/outbox-dispatch.repository.js';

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
      process.removeListener('message', receive);
      reject(new Error('Fixture barrier timeout'));
    }, 15_000);
    function receive(message: unknown) {
      clearTimeout(timer);
      if (message === expected) resolve();
      else reject(new Error('Unexpected fixture command'));
    }
    process.once('message', receive);
  });
}

// Test-only, one real repository claim per process. No scheduler or SMTP.
async function run() {
  const url = process.env.TEST_DATABASE_URL;
  const [ownerId, ...eventIds] = process.argv.slice(2);
  if (
    !process.send ||
    !process.connected ||
    process.env.NODE_ENV !== 'test' ||
    !url ||
    process.env.DATABASE_URL !== url ||
    !ownerId ||
    eventIds.length < 1 ||
    eventIds.length > 2 ||
    new Set(eventIds).size !== eventIds.length
  )
    throw new Error('Invalid fixture invocation');
  const db = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !['127.0.0.1', 'localhost'].includes(db.hostname) ||
    !decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test')
  )
    throw new Error('Expected local disposable test database');

  const prisma = new PrismaService(
    new ConfigService<AppEnv, true>({
      DATABASE_URL: url,
      DATABASE_POOL_MAX: 2,
    }),
  );
  try {
    await prisma.onModuleInit();
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    const rows = await prisma.outboxEvent.findMany({ where: { id: { in: eventIds } } });
    if (
      owner.email !== 'multiprocess-' + ownerId + '@example.test' ||
      rows.length !== eventIds.length ||
      rows.some(
        (row) =>
          row.actorUserId !== ownerId ||
          row.type !== 'account.security.changed' ||
          row.status !== 'PENDING',
      )
    )
      throw new Error('Expected dedicated synthetic events');

    const repo = new OutboxDispatchRepository(prisma);
    const start = command('start');
    await report('ready');
    await start;
    const claim = await repo.claim();
    if (
      claim &&
      (!eventIds.includes(claim.id) || claim.status !== 'PROCESSING' || claim.attemptCount !== 1)
    )
      throw new Error('Unexpected claim');

    // Both children must report before either is allowed to process a claim.
    const release = command('release');
    await report('claimed', { id: claim?.id ?? null, attemptCount: claim?.attemptCount ?? null });
    await release;
    const result = claim ? await repo.process(claim) : null;
    if (claim && result !== 'processed') throw new Error('Expected durable completion');
    await report('settled', { id: claim?.id ?? null, result });
  } finally {
    await prisma.onApplicationShutdown();
  }
}

const parentDisconnected = () => process.exit(1);
try {
  process.once('disconnect', parentDisconnected);
  setTimeout(() => process.exit(1), 30_000).unref();
  await run();
  process.off('disconnect', parentDisconnected);
  process.disconnect?.();
} catch {
  process.send?.({ stage: 'fixture-error', pid: process.pid });
  process.exitCode = 1;
  process.off('disconnect', parentDisconnected);
  process.disconnect?.();
}
