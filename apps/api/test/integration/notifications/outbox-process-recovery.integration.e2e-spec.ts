import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../../src/common/config/env.schema.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { recordMfaSecurityEvent } from '../../../src/core/authentication/services/record-mfa-security-event.js';

type Claim = NonNullable<Awaited<ReturnType<OutboxDispatchRepository['claim']>>>;
type Checkpoint = 'claimed' | 'before-commit' | 'committed';
type CheckpointMessage = { stage: Checkpoint; pid: number; claim: Claim };

function localTestUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (process.env.NODE_ENV !== 'test' || !url || process.env.DATABASE_URL !== url)
    throw new Error('Process recovery requires identical explicit test URLs');
  const parsed = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    !['127.0.0.1', 'localhost'].includes(parsed.hostname) ||
    !decodeURIComponent(parsed.pathname.slice(1)).toLowerCase().endsWith('_test')
  )
    throw new Error('Process recovery requires a local disposable test database');
  return url;
}

async function crashAt(
  checkpoint: Checkpoint,
  eventId: string,
  ownerId: string,
  observe?: (claim: Claim) => Promise<void>,
): Promise<Claim> {
  const url = localTestUrl();
  const child = fork(
    fileURLToPath(new URL('../../support/outbox-process-recovery.fixture.ts', import.meta.url)),
    [checkpoint, eventId, ownerId],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      execArgv: ['--import', 'tsx'],
      env: { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
    },
  );
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    child.once('close', (code, signal) => resolve({ code, signal })),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reached = await new Promise<CheckpointMessage>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Child did not reach crash checkpoint')), 15_000);
      child.once('error', () => reject(new Error('Child could not start')));
      child.once('exit', () => reject(new Error('Child exited before checkpoint')));
      child.once('message', (message) => {
        const m = message as Partial<CheckpointMessage>;
        if (
          m.stage !== checkpoint ||
          m.pid !== child.pid ||
          m.pid === process.pid ||
          m.claim?.id !== eventId ||
          m.claim.status !== 'PROCESSING' ||
          !(m.claim.leaseUntil instanceof Date)
        )
          reject(new Error('Unexpected crash checkpoint'));
        else resolve(m as CheckpointMessage);
      });
    });
    clearTimeout(timer);
    await observe?.(reached.claim);
    expect(child.kill('SIGKILL')).toBe(true);
    expect(await closed).toEqual({ code: null, signal: 'SIGKILL' });
    return reached.claim;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  }
}

describe('Outbox independent process crash recovery', () => {
  let prisma: PrismaService;
  let recovery: OutboxDispatchRepository;
  let owner: string | undefined;
  const due = new Date('1900-01-01T00:00:00.000Z');

  beforeAll(async () => {
    const url = localTestUrl();
    prisma = new PrismaService(
      new ConfigService<AppEnv, true>({
        DATABASE_URL: url,
        DATABASE_POOL_MAX: 2,
      }),
    );
    await prisma.onModuleInit();
    recovery = new OutboxDispatchRepository(prisma);
  });

  async function seed() {
    owner = randomUUID();
    const id = owner;
    return prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id,
          email: 'process-recovery-' + id + '@example.test',
          passwordHash: 'test-only',
          emailVerified: true,
        },
      });
      await recordMfaSecurityEvent(tx, id, 'FIRST_TOTP_CONFIRMED');
      const event = await tx.outboxEvent.findFirstOrThrow({ where: { actorUserId: id } });
      return tx.outboxEvent.update({ where: { id: event.id }, data: { availableAt: due } });
    });
  }

  afterEach(async () => {
    if (!owner || !prisma) return;
    await prisma.notification.deleteMany({ where: { recipientId: owner } });
    await prisma.outboxEvent.deleteMany({ where: { actorUserId: owner } });
    await prisma.mfaLifecycleAudit.deleteMany({ where: { userId: owner } });
    await prisma.user.deleteMany({ where: { id: owner } });
    owner = undefined;
  });
  afterAll(async () => {
    await prisma?.onApplicationShutdown();
  });

  async function assertOneEffect(id: string) {
    const row = await prisma.outboxEvent.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'PROCESSED', leaseUntil: null, lastErrorCode: null });
    expect(row.processedAt).not.toBeNull();
    const notifications = await prisma.notification.findMany({ where: { eventId: id } });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      recipientId: owner,
      category: 'ACCOUNT',
      scope: 'USER',
      templateKey: 'account.security.changed',
    });
    expect(await prisma.mfaLifecycleAudit.count({ where: { userId: owner } })).toBe(1);
    expect(
      await prisma.notificationDelivery.count({ where: { notificationId: notifications[0]!.id } }),
    ).toBe(0);
    return row;
  }

  it.each(['claimed', 'before-commit'] as const)(
    'recovers after SIGKILL at %s with a new fence and one durable effect',
    async (stage) => {
      const event = await seed();
      const stale = await crashAt(stage, event.id, owner!, async () => {
        // Read from the independent parent connection while child is alive.
        expect(await prisma.notification.count({ where: { eventId: event.id } })).toBe(0);
        expect(
          await prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }),
        ).toMatchObject({
          status: 'PROCESSING',
          attemptCount: 1,
        });
      });
      const abandoned = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
      expect(abandoned).toMatchObject({
        status: 'PROCESSING',
        attemptCount: 1,
        leaseUntil: stale.leaseUntil,
      });
      expect(await prisma.notification.count({ where: { eventId: event.id } })).toBe(0);
      // Before expiry, the abandoned claim is not eligible. Avoid claiming
      // unrelated suite data by observing the exact row rather than polling.
      expect(abandoned.leaseUntil!.getTime()).toBeGreaterThan(Date.now());
      // Advance only the synthetic row's lease; no host clock or real wait.
      await prisma.outboxEvent.update({ where: { id: event.id }, data: { leaseUntil: due } });
      const fresh = await recovery.claim();
      expect(fresh).toMatchObject({ id: event.id, status: 'PROCESSING', attemptCount: 2 });
      expect(fresh!.leaseUntil).not.toEqual(stale.leaseUntil);
      expect(await recovery.process(stale)).toBe('lease_lost');
      expect(await recovery.retry(stale)).toBe('lease_lost');
      expect(await recovery.process(fresh!)).toBe('processed');
      expect((await assertOneEffect(event.id)).attemptCount).toBe(2);
    },
    30_000,
  );

  it('preserves a committed effect after SIGKILL and rejects stale completion or retry', async () => {
    const event = await seed();
    const stale = await crashAt('committed', event.id, owner!, async () => {
      await assertOneEffect(event.id);
    });
    const before = await assertOneEffect(event.id);
    expect(before.attemptCount).toBe(1);
    expect(await recovery.process(stale)).toBe('lease_lost');
    expect(await recovery.retry(stale)).toBe('lease_lost');
    expect(await assertOneEffect(event.id)).toEqual(before);
  }, 30_000);
});
