import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ConfigService } from '@nestjs/config';
import { describe, it, expect, vi } from 'vitest';
import type { AppEnv } from '../../../src/common/config/env.schema.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { recordMfaSecurityEvent } from '../../../src/core/authentication/services/record-mfa-security-event.js';

describe('Independent worker graceful SIGTERM (BW-R07)', () => {
  it('drains one real claim, cancels waiting admission and disconnects after commit', async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (process.env.NODE_ENV !== 'test' || !url || process.env.DATABASE_URL !== url)
      throw new Error('SIGTERM evidence requires identical explicit test URLs');
    const db = new URL(url);
    if (
      !['postgresql:', 'postgres:'].includes(db.protocol) ||
      !['127.0.0.1', 'localhost'].includes(db.hostname) ||
      !decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test')
    )
      throw new Error('SIGTERM evidence requires a local disposable database');
    const prisma = new PrismaService(
      new ConfigService<AppEnv, true>({
        DATABASE_URL: url,
        DATABASE_POOL_MAX: 2,
      }),
    );
    const owner = randomUUID();
    await prisma.onModuleInit();
    try {
      const [first, second] = await prisma.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            id: owner,
            email: 'sigterm-' + owner + '@example.test',
            passwordHash: 'test-only',
            emailVerified: true,
          },
        });
        await recordMfaSecurityEvent(tx, owner, 'FIRST_TOTP_CONFIRMED');
        const a = await tx.outboxEvent.findFirstOrThrow({ where: { actorUserId: owner } });
        await recordMfaSecurityEvent(tx, owner, 'FIRST_TOTP_CONFIRMED');
        const b = await tx.outboxEvent.findFirstOrThrow({
          where: { actorUserId: owner, id: { not: a.id } },
        });
        return [
          await tx.outboxEvent.update({
            where: { id: a.id },
            data: { availableAt: new Date('1900-01-01T00:00:00Z') },
          }),
          await tx.outboxEvent.update({
            where: { id: b.id },
            data: { availableAt: new Date('1901-01-01T00:00:00Z') },
          }),
        ] as const;
      });
      const child = fork(
        fileURLToPath(new URL('../../support/worker-sigterm.fixture.ts', import.meta.url)),
        [first.id, second.id, owner],
        {
          cwd: fileURLToPath(new URL('../../../', import.meta.url)),
          execArgv: ['--import', 'tsx'],
          env: { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url },
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        },
      );
      const messages: unknown[] = [];
      let spawnFailed = false;
      let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
      child.on('message', (message) => messages.push(message));
      child.once('error', () => {
        spawnFailed = true;
      });
      const closed = new Promise<void>((resolve) =>
        child.once('close', (code, signal) => {
          exit = { code, signal };
          resolve();
        }),
      );
      const waitMessage = async (index: number, expected: Record<string, unknown>) => {
        await vi.waitFor(
          () => {
            expect(spawnFailed).toBe(false);
            expect(messages[index]).toMatchObject({ ...expected, pid: child.pid });
          },
          { timeout: 8_000 },
        );
      };
      const state = (id: string) => prisma.outboxEvent.findUniqueOrThrow({ where: { id } });
      try {
        expect(child.pid).not.toBe(process.pid);
        await waitMessage(0, { stage: 'ready', active: 1, waiting: 1 });
        expect(await state(first.id)).toMatchObject({ status: 'PROCESSING', attemptCount: 1 });
        expect(await state(second.id)).toMatchObject({ status: 'PENDING', attemptCount: 0 });
        expect(await prisma.notification.count({ where: { recipientId: owner } })).toBe(0);
        expect(child.kill('SIGTERM')).toBe(true);
        await waitMessage(1, {
          stage: 'draining',
          active: 1,
          waiting: 0,
          cancelled: 1,
          claims: 1,
          retentionRuns: 0,
        });
        expect(exit).toBeUndefined();
        expect(await state(first.id)).toMatchObject({ status: 'PROCESSING', attemptCount: 1 });
        expect(await prisma.notification.count({ where: { recipientId: owner } })).toBe(0);
        await new Promise<void>((resolve, reject) =>
          child.send('release', (error) => (error ? reject(error) : resolve())),
        );
        await waitMessage(2, {
          stage: 'disconnected',
          claims: 1,
          retentionRuns: 0,
          committed: true,
          disconnected: true,
        });
        await vi.waitFor(() => expect(exit).toEqual({ code: null, signal: 'SIGTERM' }), {
          timeout: 8_000,
        });
        expect(messages).toHaveLength(3);
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await closed;
      }
      expect(await state(first.id)).toMatchObject({
        status: 'PROCESSED',
        attemptCount: 1,
        leaseUntil: null,
        lastErrorCode: null,
      });
      expect(await state(second.id)).toMatchObject({
        status: 'PENDING',
        attemptCount: 0,
        leaseUntil: null,
      });
      expect(await prisma.notification.count({ where: { eventId: first.id } })).toBe(1);
      expect(await prisma.notification.count({ where: { eventId: second.id } })).toBe(0);
      const recovery = new OutboxDispatchRepository(prisma);
      const fresh = await recovery.claim();
      expect(fresh?.id).toBe(second.id);
      expect(await recovery.process(fresh!)).toBe('processed');
      expect(await prisma.notification.count({ where: { eventId: second.id } })).toBe(1);
      expect(await prisma.mfaLifecycleAudit.count({ where: { userId: owner } })).toBe(2);
    } finally {
      try {
        await prisma.notification.deleteMany({ where: { recipientId: owner } });
        await prisma.outboxEvent.deleteMany({ where: { actorUserId: owner } });
        await prisma.mfaLifecycleAudit.deleteMany({ where: { userId: owner } });
        await prisma.user.deleteMany({ where: { id: owner } });
      } finally {
        await prisma.onApplicationShutdown();
      }
    }
  }, 35_000);
});
