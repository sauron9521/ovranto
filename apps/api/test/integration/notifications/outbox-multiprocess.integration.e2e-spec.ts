import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../../src/common/config/env.schema.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { recordMfaSecurityEvent } from '../../../src/core/authentication/services/record-mfa-security-event.js';
import { Prisma } from '#prisma/client';

type Message = {
  stage: string;
  pid: number;
  id?: string | null;
  attemptCount?: number | null;
  result?: string | null;
};

function fixtureUrl() {
  const url = process.env.TEST_DATABASE_URL;
  if (process.env.NODE_ENV !== 'test' || !url || process.env.DATABASE_URL !== url)
    throw new Error('Process evidence requires identical explicit test URLs');
  const db = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !['127.0.0.1', 'localhost'].includes(db.hostname) ||
    !decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test')
  )
    throw new Error('Process evidence requires a local disposable database');
  return url;
}

function worker(url: string, owner: string, ids: string[]) {
  const child = fork(
    fileURLToPath(new URL('../../support/outbox-multiprocess.fixture.ts', import.meta.url)),
    [owner, ...ids],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      execArgv: ['--import', 'tsx'],
      env: { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  );
  const messages: Message[] = [];
  let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  let spawnFailed = false;
  child.on('message', (message) => messages.push(message as Message));
  child.once('error', () => {
    spawnFailed = true;
  });
  const closed = new Promise<void>((resolve) =>
    child.once('close', (code, signal) => {
      exit = { code, signal };
      resolve();
    }),
  );
  return {
    pid: child.pid,
    async wait(index: number, stage: string) {
      await vi.waitFor(
        () => {
          expect(spawnFailed).toBe(false);
          expect(messages[index]).toMatchObject({ stage, pid: child.pid });
        },
        { timeout: 8_000 },
      );
      return messages[index]!;
    },
    send(message: string) {
      return new Promise<void>((resolve, reject) =>
        child.send(message, (error) => (error ? reject(error) : resolve())),
      );
    },
    async verifyExit() {
      await vi.waitFor(() => expect(exit).toEqual({ code: 0, signal: null }), { timeout: 8_000 });
      expect(messages).toHaveLength(3);
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    },
  };
}

describe('Competing independent Outbox processes (BW-R07)', () => {
  it.each([
    { scenario: 'one eligible event', count: 1, lockHead: false, expected: 1 },
    { scenario: 'two eligible events', count: 2, lockHead: false, expected: 2 },
    { scenario: 'locked head is skipped', count: 2, lockHead: true, expected: 1 },
  ])(
    '$scenario: distinct claims and one effect per event',
    async ({ count, lockHead, expected }) => {
      const url = fixtureUrl();
      const prisma = new PrismaService(
        new ConfigService<AppEnv, true>({
          DATABASE_URL: url,
          DATABASE_POOL_MAX: 2,
        }),
      );
      const owner = randomUUID();
      const workers: ReturnType<typeof worker>[] = [];
      await prisma.onModuleInit();
      try {
        const ids = await prisma.$transaction(async (tx) => {
          await tx.user.create({
            data: {
              id: owner,
              email: 'multiprocess-' + owner + '@example.test',
              passwordHash: 'test-only',
              emailVerified: true,
            },
          });
          const seeded: string[] = [];
          for (let i = 0; i < count; i++) {
            await recordMfaSecurityEvent(tx, owner, 'FIRST_TOTP_CONFIRMED');
            const row = await tx.outboxEvent.findFirstOrThrow({
              where: { actorUserId: owner, id: { notIn: seeded } },
            });
            await tx.outboxEvent.update({
              where: { id: row.id },
              data: {
                availableAt: new Date(Date.UTC(1900 + i, 0, 1)),
              },
            });
            seeded.push(row.id);
          }
          return seeded;
        });
        workers.push(worker(url, owner, ids), worker(url, owner, ids));
        expect(new Set([process.pid, ...workers.map((w) => w.pid)]).size).toBe(3);
        expect(workers.every((w) => typeof w.pid === 'number')).toBe(true);
        await Promise.all(workers.map((w) => w.wait(0, 'ready')));

        const claims = await prisma.$transaction(
          async (tx) => {
            // The E2E database is serial but can contain unrelated fixtures. Lock
            // their claimable rows without changing data so a losing child cannot
            // consume them. Also optionally hold the synthetic queue head lock.
            await tx.$queryRaw`
          SELECT id FROM outbox_events
          WHERE status IN ('PENDING', 'PROCESSING') AND id NOT IN (${Prisma.join(ids)})
          FOR UPDATE
        `;
            if (lockHead) {
              await tx.$queryRaw`SELECT id FROM outbox_events WHERE id = ${ids[0]!} FOR UPDATE`;
            }
            await Promise.all(workers.map((w) => w.send('start')));
            const messages = await Promise.all(workers.map((w) => w.wait(1, 'claimed')));
            const selected = messages.filter((m) => m.id !== null);
            expect(selected).toHaveLength(expected);
            expect(new Set(selected.map((m) => m.id)).size).toBe(expected);
            expect(new Set(selected.map((m) => m.id))).toEqual(
              new Set(lockHead ? ids.slice(1) : ids),
            );
            for (const m of messages) expect(m.attemptCount).toBe(m.id === null ? null : 1);
            const rows = await tx.outboxEvent.findMany({ where: { id: { in: ids } } });
            for (const row of rows) {
              const held = selected.some((m) => m.id === row.id);
              expect(row.status).toBe(held ? 'PROCESSING' : 'PENDING');
              expect(row.attemptCount).toBe(held ? 1 : 0);
              expect(row.leaseUntil === null).toBe(!held);
            }
            expect(await tx.notification.count({ where: { recipientId: owner } })).toBe(0);
            return messages;
          },
          { timeout: 20_000 },
        );

        await Promise.all(workers.map((w) => w.send('release')));
        const settled = await Promise.all(workers.map((w) => w.wait(2, 'settled')));
        for (const [i, message] of settled.entries()) {
          expect(message.id).toBe(claims[i]!.id);
          expect(message.result).toBe(message.id === null ? null : 'processed');
        }
        await Promise.all(workers.map((w) => w.verifyExit()));
        if (lockHead) {
          const head = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ids[0]! } });
          expect(head).toMatchObject({ status: 'PENDING', attemptCount: 0, leaseUntil: null });
          // Only the synthetic head is due before any other fixture.
          const repo = new OutboxDispatchRepository(prisma);
          const claim = await repo.claim();
          expect(claim?.id).toBe(head.id);
          expect(await repo.process(claim!)).toBe('processed');
        }
        for (const id of ids) {
          const row = await prisma.outboxEvent.findUniqueOrThrow({ where: { id } });
          expect(row).toMatchObject({
            status: 'PROCESSED',
            attemptCount: 1,
            leaseUntil: null,
            lastErrorCode: null,
          });
          const inbox = await prisma.notification.findMany({ where: { eventId: id } });
          expect(inbox).toHaveLength(1);
          expect(inbox[0]).toMatchObject({
            recipientId: owner,
            scope: 'USER',
            category: 'ACCOUNT',
            templateKey: 'account.security.changed',
          });
          expect(
            await prisma.notificationDelivery.count({ where: { notificationId: inbox[0]!.id } }),
          ).toBe(0);
        }
        expect(await prisma.mfaLifecycleAudit.count({ where: { userId: owner } })).toBe(count);
      } finally {
        try {
          await Promise.all(workers.map((w) => w.stop()));
          await prisma.notification.deleteMany({ where: { recipientId: owner } });
          await prisma.outboxEvent.deleteMany({ where: { actorUserId: owner } });
          await prisma.mfaLifecycleAudit.deleteMany({ where: { userId: owner } });
          await prisma.user.deleteMany({ where: { id: owner } });
        } finally {
          await prisma.onApplicationShutdown();
        }
      }
    },
    45_000,
  );
});
