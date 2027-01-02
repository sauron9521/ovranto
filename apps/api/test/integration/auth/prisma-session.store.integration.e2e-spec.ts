import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AuthenticationStorage, SessionRecord } from '@nestjs/authentication';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('PrismaSessionStore integration (e2e)', () => {
  let app: INestApplication;
  let store: PrismaSessionStore;
  let prisma: PrismaService;
  let userId: string;

  const createdSessionIds: string[] = [];

  async function createSession(overrides: Partial<SessionRecord> = {}): Promise<SessionRecord> {
    const now = new Date();

    const record: SessionRecord = {
      id: randomUUID().replaceAll('-', '').repeat(2),
      userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      lastActiveAt: now,
      ...overrides,
    };

    await store.createSession(record);
    createdSessionIds.push(record.id);

    return record;
  }

  beforeAll(async () => {
    useTestDatabase();

    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
      providers: [
        PrismaSessionStore,
        {
          provide: AuthenticationStorage,
          useValue: {
            registerSource: () => undefined,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    store = app.get(PrismaSessionStore);
    prisma = app.get(PrismaService);

    const user = await prisma.user.create({
      data: {
        email: `session-store-${randomUUID()}@example.com`,
        passwordHash: 'test-password-hash',
      },
      select: { id: true },
    });

    userId = user.id;
  }, 20_000);

  afterAll(async () => {
    try {
      if (prisma) {
        if (createdSessionIds.length > 0) {
          await prisma.session.deleteMany({
            where: { id: { in: createdSessionIds } },
          });
        }

        if (userId) {
          await prisma.user.deleteMany({
            where: { id: userId },
          });
        }
      }
    } finally {
      if (app) {
        await app.close();
      }
    }
  }, 20_000);

  it('creates and reads a session from PostgreSQL', async () => {
    const record = await createSession();

    const result = await store.getSession(record.id);

    expect(result).toEqual(record);
  });

  it('serializes Admin session creation behind a committed membership revocation', async () => {
    const grantor = await prisma.user.create({
      data: { email: `br48-grantor-${randomUUID()}@example.test`, passwordHash: 'fixture-only' },
    });
    await prisma.adminMembership.create({
      data: {
        userId,
        origin: 'EXPLICIT_ASSIGNMENT',
        status: 'ACTIVE',
        grantedAt: new Date(),
        grantedById: grantor.id,
      },
    });
    let issuance: Promise<unknown> | undefined;
    let blocked = false;
    const now = new Date();
    const record = {
      id: randomUUID().replaceAll('-', '').repeat(2),
      userId,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      metadata: { purpose: 'admin' },
    };
    try {
      await prisma.$transaction(
        async (tx) => {
          const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid FROM "users" WHERE "id" = ${userId} FOR UPDATE
          `;
          issuance = store.createSession(record).then(
            () => 'ISSUED',
            (error: unknown) => error,
          );
          for (let attempt = 0; attempt < 40; attempt++) {
            // A separate transaction observes new backends, not the holder's cached stats snapshot.
            const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
              SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity AS activity
                WHERE activity.datname = current_database()
                  AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
              ) AS blocked
            `;
            if (state?.blocked) {
              blocked = true;
              break;
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 50));
          }
          await tx.adminMembership.update({
            where: { userId },
            data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantor.id },
          });
        },
        { timeout: 15_000 },
      );
      expect(blocked).toBe(true);
      expect(await issuance).toMatchObject({ message: 'Invalid credentials', status: 401 });
      expect(await prisma.session.findUnique({ where: { id: record.id } })).toBeNull();
      const ordinary = await createSession();
      expect(await store.getSession(ordinary.id)).toEqual(ordinary);
    } finally {
      await issuance;
      await prisma.session.deleteMany({ where: { id: record.id } });
      await prisma.adminMembership.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: grantor.id } });
    }
  }, 20_000);

  it('returns undefined for a missing session', async () => {
    await expect(
      store.getSession(randomUUID().replaceAll('-', '').repeat(2)),
    ).resolves.toBeUndefined();
  });

  it('persists optional MFA and metadata fields', async () => {
    const record = await createSession({
      mfa: 'verified',
      metadata: { ip: '127.0.0.1' },
    });

    const result = await store.getSession(record.id);

    expect(result?.mfa).toBe('verified');
    expect(result?.metadata).toEqual({ ip: '127.0.0.1' });
  });

  it('updates lastActiveAt only when the new timestamp is later', async () => {
    const record = await createSession();
    const newerTime = new Date(record.lastActiveAt.getTime() + 60_000);
    const olderTime = new Date(record.lastActiveAt.getTime() - 60_000);

    await store.touchSession(record.id, newerTime);
    await store.touchSession(record.id, olderTime);

    const result = await store.getSession(record.id);

    expect(result?.lastActiveAt.getTime()).toBe(newerTime.getTime());
  });

  it('does not recreate a session when touching a deleted session', async () => {
    const record = await createSession();

    await store.deleteSession(record.id);
    await store.touchSession(record.id, new Date(record.lastActiveAt.getTime() + 60_000));

    await expect(store.getSession(record.id)).resolves.toBeUndefined();
  });

  it('returns true on the first delete and false on the second', async () => {
    const record = await createSession();

    await expect(store.deleteSession(record.id)).resolves.toBe(true);
    await expect(store.deleteSession(record.id)).resolves.toBe(false);
  });

  it('discards only an exact Admin-purpose session owned by the resolved user, once', async () => {
    const admin = await createSession({
      id: randomBytes(32).toString('base64url'),
      metadata: { purpose: 'admin' },
    });
    const ordinary = await createSession({ id: randomBytes(32).toString('base64url') });
    const anotherAdmin = await createSession({
      id: randomBytes(32).toString('base64url'),
      metadata: { purpose: 'admin' },
    });
    await expect(store.discardAdminSession(admin.id, randomUUID())).resolves.toBe(false);
    await expect(store.discardAdminSession(ordinary.id, userId)).resolves.toBe(false);
    const results = await Promise.all([
      store.discardAdminSession(admin.id, userId),
      store.discardAdminSession(admin.id, userId),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((result) => !result)).toHaveLength(1);
    expect(await store.getSession(admin.id)).toBeUndefined();
    expect(await store.getSession(ordinary.id)).toEqual(ordinary);
    expect(await store.getSession(anotherAdmin.id)).toEqual(anotherAdmin);
  });

  it('deletes only sessions belonging to the requested user', async () => {
    const first = await createSession();
    const second = await createSession();

    await store.deleteUserSessions(userId);

    expect(await store.getSession(first.id)).toBeUndefined();
    expect(await store.getSession(second.id)).toBeUndefined();

    const otherUser = await prisma.user.create({
      data: {
        email: `session-other-${randomUUID()}@example.com`,
        passwordHash: 'test-password-hash',
      },
      select: { id: true },
    });

    let otherSessionId: string | undefined;

    try {
      const now = new Date();
      const otherSession: SessionRecord = {
        id: randomUUID().replaceAll('-', '').repeat(2),
        userId: otherUser.id,
        createdAt: now,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        lastActiveAt: now,
      };

      await store.createSession(otherSession);
      otherSessionId = otherSession.id;

      await store.deleteUserSessions(userId);

      expect(await store.getSession(otherSession.id)).toEqual(otherSession);
    } finally {
      if (otherSessionId) {
        await prisma.session.deleteMany({
          where: { id: otherSessionId },
        });
      }

      await prisma.user.deleteMany({
        where: { id: otherUser.id },
      });
    }
  });

  it('allows only one concurrent delete to report success', async () => {
    const record = await createSession();

    const results = await Promise.all([
      store.deleteSession(record.id),
      store.deleteSession(record.id),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((result) => !result)).toHaveLength(1);
  });

  it('deletes sessions expired before or exactly at the cutoff but retains later expiry', async () => {
    const cutoff = new Date('2026-11-10T12:00:00.000Z');
    const createdAt = new Date(cutoff.getTime() - 120_000);

    const before = await createSession({
      createdAt,
      lastActiveAt: createdAt,
      expiresAt: new Date(cutoff.getTime() - 1),
    });
    const exactly = await createSession({
      createdAt,
      lastActiveAt: createdAt,
      expiresAt: cutoff,
    });
    const after = await createSession({
      createdAt,
      lastActiveAt: createdAt,
      expiresAt: new Date(cutoff.getTime() + 1),
    });

    await store.deleteExpiredSessions(cutoff);

    const remaining = await prisma.session.findMany({
      where: { id: { in: [before.id, exactly.id, after.id] } },
      select: { id: true, expiresAt: true },
    });

    expect(remaining).toEqual([{ id: after.id, expiresAt: after.expiresAt }]);

    // Daily cleanup can be retried safely without removing a live session.
    await store.deleteExpiredSessions(cutoff);
    expect(await prisma.session.count({ where: { id: after.id } })).toBe(1);
  });

  it('removes expired sessions across owners without touching active sessions or users', async () => {
    const otherUser = await prisma.user.create({
      data: {
        email: `session-expiration-other-${randomUUID()}@example.test`,
        passwordHash: 'test-password-hash',
      },
      select: { id: true },
    });

    const cutoff = new Date('2026-11-10T12:00:00.000Z');
    const createdAt = new Date(cutoff.getTime() - 120_000);
    const ownExpired = await createSession({
      createdAt,
      lastActiveAt: createdAt,
      expiresAt: new Date(cutoff.getTime() - 1),
    });
    const ownLive = await createSession({
      createdAt,
      lastActiveAt: createdAt,
      expiresAt: new Date(cutoff.getTime() + 60_000),
    });
    const otherExpired: SessionRecord = {
      id: randomUUID().replaceAll('-', '').repeat(2),
      userId: otherUser.id,
      createdAt,
      lastActiveAt: createdAt,
      expiresAt: cutoff,
    };
    const otherLive: SessionRecord = {
      ...otherExpired,
      id: randomUUID().replaceAll('-', '').repeat(2),
      expiresAt: new Date(cutoff.getTime() + 60_000),
    };

    try {
      await store.createSession(otherExpired);
      await store.createSession(otherLive);
      await store.deleteExpiredSessions(cutoff);

      const sessions = await prisma.session.findMany({
        where: {
          id: {
            in: [ownExpired.id, ownLive.id, otherExpired.id, otherLive.id],
          },
        },
        select: { id: true },
      });
      expect(sessions.map((session) => session.id).sort()).toEqual(
        [ownLive.id, otherLive.id].sort(),
      );
      expect(
        await prisma.user.count({
          where: { id: { in: [userId, otherUser.id] } },
        }),
      ).toBe(2);
    } finally {
      await prisma.user.delete({ where: { id: otherUser.id } });
    }
  });
});
