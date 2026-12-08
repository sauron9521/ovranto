import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../src/common/config/env.schema.js';
import type { Prisma } from '#prisma/client';
import { PrismaService } from '../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../src/core/notifications/repositories/outbox-dispatch.repository.js';

type Claim = NonNullable<Awaited<ReturnType<OutboxDispatchRepository['claim']>>>;
type Checkpoint = 'claimed' | 'before-commit' | 'committed';

// This is an IPC-only test fixture, not a worker entrypoint. Never load .env,
// enable scheduling, inherit a mail transport, or connect to a remote DB.
async function run() {
  const url = process.env.TEST_DATABASE_URL;
  const [checkpoint, eventId, ownerId] = process.argv.slice(2);
  if (
    !process.send ||
    !process.connected ||
    process.env.NODE_ENV !== 'test' ||
    !url ||
    process.env.DATABASE_URL !== url ||
    !['claimed', 'before-commit', 'committed'].includes(checkpoint ?? '') ||
    !eventId ||
    !ownerId
  )
    throw new Error('Invalid crash fixture invocation');
  const parsed = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    !['127.0.0.1', 'localhost'].includes(parsed.hostname) ||
    !decodeURIComponent(parsed.pathname.slice(1)).toLowerCase().endsWith('_test')
  )
    throw new Error('Crash fixture requires a local test database');

  const prisma = new PrismaService(
    new ConfigService<AppEnv, true>({
      DATABASE_URL: url,
      DATABASE_POOL_MAX: 2,
    }),
  );
  const park = async (stage: Checkpoint, claim: Claim): Promise<never> => {
    process.send!({ stage, pid: process.pid, claim });
    // If the parent disappears, exit rather than leaving a detached process.
    return new Promise<never>((_, reject) => {
      const timeout = setTimeout(() => reject(new Error('Fixture checkpoint timeout')), 15_000);
      process.once('disconnect', () => {
        clearTimeout(timeout);
        reject(new Error('Fixture parent disconnected'));
      });
    });
  };
  try {
    await prisma.onModuleInit();
    const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    if (
      owner.email !== 'process-recovery-' + ownerId + '@example.test' ||
      event.actorUserId !== ownerId ||
      event.type !== 'account.security.changed' ||
      event.status !== 'PENDING'
    )
      throw new Error('Expected dedicated synthetic event');
    // Do not let this fixture claim a different test's work. The suite runs
    // serially against its disposable database, with no scheduled workers.
    const [next] = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM outbox_events
      WHERE (status = 'PENDING' AND available_at <= statement_timestamp())
        OR (status = 'PROCESSING' AND (lease_until IS NULL OR lease_until <= statement_timestamp()))
      ORDER BY available_at, id LIMIT 1
    `;
    if (next?.id !== eventId) throw new Error('Synthetic event is not first claim candidate');
    const repository = new OutboxDispatchRepository(prisma);
    const claim = await repository.claim();
    if (!claim || claim.id !== eventId || claim.status !== 'PROCESSING') {
      throw new Error('Unexpected fixture claim');
    }
    if (checkpoint === 'claimed') await park('claimed', claim);
    if (checkpoint === 'before-commit') {
      // Keep the REAL repository transaction open after all writes and before
      // its callback returns. SIGKILL must roll back those writes in PostgreSQL.
      const paused = new OutboxDispatchRepository({
        $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          prisma.$transaction(
            async (tx) => {
              const result = await work(tx);
              if (result !== 'processed') throw new Error('Expected processed transaction');
              return park('before-commit', claim);
            },
            { timeout: 10_000 },
          ),
      } as unknown as PrismaService);
      await paused.process(claim);
      throw new Error('Unexpected pre-commit return');
    }
    if ((await repository.process(claim)) !== 'processed')
      throw new Error('Expected committed event');
    await park('committed', claim);
  } finally {
    await prisma.onApplicationShutdown();
  }
}

try {
  await run();
} catch {
  // Never echo raw connection details, SQL, payloads or exception text.
  process.send?.({ stage: 'fixture-error' });
  process.exitCode = 1;
  process.disconnect?.();
}
