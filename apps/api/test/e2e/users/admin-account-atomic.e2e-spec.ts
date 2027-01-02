import { randomBytes, randomUUID } from 'node:crypto';

import {
  PasswordHasher,
  type RefreshTokenRecord,
  type SessionRecord,
} from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { AdminAccountStatusService } from '../../../src/core/accounts/services/admin-account-status.service.js';
import type { AdminStaffRole } from '#prisma/client';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('internal atomic account status + revocation (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let statusService: AdminAccountStatusService;
  let sessionStore: PrismaSessionStore;
  let tokenStore: PrismaTokenStore;
  const operatorId = randomUUID();
  const backupOperatorId = randomUUID();
  const plainAdminId = randomUUID();
  const ownedIds: string[] = [];
  const beforeAllowlist = process.env.SUPERADMIN_USER_IDS;
  const password = 'StrongPassword123!';
  let passwordHash: string;

  async function seed(role: 'ADMIN' | 'TRAINER' | 'ATHLETE', id = randomUUID()) {
    const email = `atomic-status-${id}@example.test`;
    await prisma.user.create({
      data: { id, email, role, passwordHash, emailVerified: true },
    });
    ownedIds.push(id);
    return { id, email };
  }

  function transactionGate() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  async function grantFixtureMembership(userId: string, role: AdminStaffRole = 'SUPER_ADMIN') {
    return prisma.adminMembership.create({
      data: {
        userId,
        role,
        status: 'ACTIVE',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: plainAdminId,
      },
    });
  }

  async function assertDeniedAfterRevocation(
    id: string,
    sessionCookie: string,
    accessToken: string,
    refreshToken: string,
  ) {
    const cookie = await request(app.getHttpServer()).get('/users/me').set('Cookie', sessionCookie);
    const jwt = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${accessToken}`);
    const refresh = await request(app.getHttpServer())
      .post('/auth/token/refresh')
      .send({ refreshToken });
    for (const response of [cookie, jwt, refresh]) {
      expect(response.status).toBe(401);
      expect(response.headers['cache-control']).toContain('no-store');
    }
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id },
      select: { status: true, authInvalidatedAt: true },
    });
    expect(stored.authInvalidatedAt).toBeInstanceOf(Date);
  }

  beforeAll(async () => {
    useTestDatabase();
    process.env.SUPERADMIN_USER_IDS = [operatorId, backupOperatorId].join(',');
    const ref = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = ref.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    prisma = app.get(PrismaService);
    statusService = app.get(AdminAccountStatusService);
    sessionStore = app.get(PrismaSessionStore);
    tokenStore = app.get(PrismaTokenStore);
    passwordHash = await app.get(PasswordHasher).hash(password);
    await seed('ADMIN', operatorId);
    await seed('ADMIN', backupOperatorId);
    await seed('ADMIN', plainAdminId);
    await grantFixtureMembership(operatorId);
    await grantFixtureMembership(backupOperatorId);
  }, 35_000);

  afterAll(async () => {
    try {
      if (prisma && ownedIds.length) {
        await prisma.adminMembership.deleteMany({ where: { userId: { in: ownedIds } } });
        await prisma.user.deleteMany({ where: { id: { in: ownedIds } } });
      }
    } finally {
      await app?.close();
      if (beforeAllowlist === undefined) delete process.env.SUPERADMIN_USER_IDS;
      else process.env.SUPERADMIN_USER_IDS = beforeAllowlist;
    }
  }, 25_000);

  it('atomically revokes cookie/refresh and invalidates old JWT across reactivation', async () => {
    const target = await seed('ATHLETE');
    const session = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: target.email, password });
    expect(session.status).toBe(200);
    const cookieHeaders = session.headers['set-cookie'];
    const cookies = Array.isArray(cookieHeaders)
      ? cookieHeaders
      : cookieHeaders
        ? [cookieHeaders]
        : [];
    const sessionCookie = cookies
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='))!;
    expect(sessionCookie).toBeTruthy();
    const pair = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: target.email, password });
    expect(pair.status).toBe(200);
    const { accessToken, refreshToken } = pair.body as {
      accessToken: string;
      refreshToken: string;
    };
    expect(accessToken).toBeTruthy();
    expect(refreshToken).toBeTruthy();

    const changed = await statusService.transition(
      operatorId,
      target.id,
      'SUSPEND',
      'ACTIVE',
      'SECURITY',
    );
    expect(changed).toEqual({ kind: 'changed', status: 'SUSPENDED' });
    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(0);
    expect(
      await prisma.refreshToken.count({
        where: { userId: target.id, revoked: false },
      }),
    ).toBe(0);
    expect(
      await prisma.refreshTokenFamily.count({
        where: { userId: target.id, revokedAt: null },
      }),
    ).toBe(0);
    await assertDeniedAfterRevocation(target.id, sessionCookie, accessToken, refreshToken);

    // Repeat requests remain authorized and harmless.
    await expect(
      statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
    ).resolves.toEqual({ kind: 'unchanged', status: 'SUSPENDED' });
    const beforeReactivation = await prisma.user.findUniqueOrThrow({
      where: { id: target.id },
      select: { authInvalidatedAt: true },
    });

    await expect(
      statusService.transition(operatorId, target.id, 'REACTIVATE', 'SUSPENDED', 'SECURITY'),
    ).resolves.toEqual({ kind: 'changed', status: 'ACTIVE' });
    const afterReactivation = await prisma.user.findUniqueOrThrow({
      where: { id: target.id },
      select: { authInvalidatedAt: true },
    });
    expect(afterReactivation.authInvalidatedAt!.getTime()).toBeGreaterThanOrEqual(
      beforeReactivation.authInvalidatedAt!.getTime(),
    );
    await assertDeniedAfterRevocation(target.id, sessionCookie, accessToken, refreshToken);

    const events = await prisma.adminAccountStatusAudit.findMany({
      where: { targetId: target.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(events).toHaveLength(2);
    expect(
      events.map(({ action, actorId, fromStatus, toStatus, reasonCode }) => ({
        action,
        actorId,
        fromStatus,
        toStatus,
        reasonCode,
      })),
    ).toEqual([
      {
        action: 'SUSPEND',
        actorId: operatorId,
        fromStatus: 'ACTIVE',
        toStatus: 'SUSPENDED',
        reasonCode: 'SECURITY',
      },
      {
        action: 'REACTIVATE',
        actorId: operatorId,
        fromStatus: 'SUSPENDED',
        toStatus: 'ACTIVE',
        reasonCode: 'SECURITY',
      },
    ]);
    expect(events[0]?.occurredAt).toBeInstanceOf(Date);

    // JWT iat is whole seconds. A newly minted access token one second after
    // reactivation must work; the old one must remain invalid forever.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const newPair = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: target.email, password });
    expect(newPair.status).toBe(200);
    const newJwt = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${newPair.body.accessToken}`);
    expect(newJwt.status).toBe(200);
    expect(newJwt.body.id).toBe(target.id);
  }, 25_000);

  it('rolls back the factor claim, account status, revocations and audit in one caller transaction', async () => {
    // Use the existing allowlisted operator for the status command.
    // The synthetic factor belongs to that operator, not to the target.
    const target = await seed('ATHLETE');
    const mfa = app.get(PrismaMfaStore);
    await mfa.saveTotp(operatorId, { secret: 'v1.synthetic', confirmed: true });
    const now = new Date();
    await sessionStore.createSession({
      id: randomBytes(32).toString('hex'),
      userId: target.id,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: new Date(now.getTime() + 3600_000),
    });
    await tokenStore.saveRefreshToken({
      id: randomBytes(32).toString('hex'),
      familyId: randomBytes(32).toString('hex'),
      userId: target.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 3600_000),
      familyExpiresAt: new Date(now.getTime() + 7 * 86400_000),
      claims: { amr: ['pwd'] },
    });
    const command = {
      targetId: target.id,
      action: 'SUSPEND',
      expectedStatus: 'ACTIVE',
      reasonCode: 'SECURITY',
    };
    const rollback = new Error('fixture rollback');
    try {
      await expect(
        mfa.withLockedOwnerAndTarget(operatorId, target.id, async (tx, bound) => {
          expect(await bound.claimTotpStep(operatorId, 42)).toBe(true);
          expect(await statusService.transitionWithinTransaction(tx, operatorId, command)).toEqual({
            kind: 'changed',
            status: 'SUSPENDED',
          });
          expect(await tx.session.count({ where: { userId: target.id } })).toBe(0);
          expect(await tx.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(
            1,
          );
          throw rollback;
        }),
      ).rejects.toBe(rollback);
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: target.id },
          select: { status: true, authInvalidatedAt: true },
        }),
      ).toEqual({ status: 'ACTIVE', authInvalidatedAt: null });
      expect(await prisma.session.count({ where: { userId: target.id } })).toBe(1);
      expect(
        await prisma.refreshToken.count({ where: { userId: target.id, revoked: false } }),
      ).toBe(1);
      expect(
        await prisma.refreshTokenFamily.count({ where: { userId: target.id, revokedAt: null } }),
      ).toBe(1);
      expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(
        0,
      );
      await expect(
        mfa.withLockedOwnerAndTarget(operatorId, target.id, async (tx, bound) => {
          expect(await bound.claimTotpStep(operatorId, 42)).toBe(true);
          return statusService.transitionWithinTransaction(tx, operatorId, command);
        }),
      ).resolves.toEqual({ kind: 'changed', status: 'SUSPENDED' });
      expect(await prisma.session.count({ where: { userId: target.id } })).toBe(0);
      expect(
        await prisma.refreshToken.count({ where: { userId: target.id, revoked: false } }),
      ).toBe(0);
      expect(
        await prisma.refreshTokenFamily.count({ where: { userId: target.id, revokedAt: null } }),
      ).toBe(0);
      expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(
        1,
      );
      expect(await mfa.claimTotpStep(operatorId, 42)).toBe(false);
    } finally {
      await mfa.saveTotp(operatorId, null);
    }
  }, 20_000);

  it('rejects non-operators, self/backup lockout and stale commands without mutations', async () => {
    const target = await seed('TRAINER');
    await expect(
      statusService.transition(plainAdminId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
    ).rejects.toThrow('Insufficient administrative permissions');
    await expect(
      statusService.transition(operatorId, operatorId, 'SUSPEND', 'ACTIVE', 'SECURITY'),
    ).rejects.toThrow('Suspending an operator or self is not allowed');
    await expect(
      statusService.transition(operatorId, backupOperatorId, 'SUSPEND', 'ACTIVE', 'SECURITY'),
    ).rejects.toThrow('Suspending an operator or self is not allowed');
    await expect(
      statusService.transition(operatorId, randomUUID(), 'SUSPEND', 'ACTIVE', 'SECURITY'),
    ).rejects.toThrow('Account not found');
    await prisma.user.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    await expect(
      statusService.transition(operatorId, target.id, 'REACTIVATE', 'ACTIVE', 'SECURITY'),
    ).rejects.toThrow('Account status changed; refresh before retrying');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(user.status).toBe('SUSPENDED');
    expect(user.authInvalidatedAt).toBeNull();
    expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(0);
  });

  it('denies allowlisted actors without current persisted manage authority, before exposing target existence or no-op', async () => {
    const target = await seed('ATHLETE');
    const membership = () =>
      prisma.adminMembership.findUniqueOrThrow({ where: { userId: backupOperatorId } });
    const deny = async () => {
      await expect(
        statusService.transition(
          backupOperatorId,
          target.id,
          'REACTIVATE',
          'SUSPENDED',
          'SECURITY',
        ),
      ).rejects.toThrow('Insufficient administrative permissions');
      await expect(
        statusService.transition(backupOperatorId, randomUUID(), 'SUSPEND', 'ACTIVE', 'SECURITY'),
      ).rejects.toThrow('Insufficient administrative permissions');
      await expect(
        prisma.$transaction((tx) =>
          statusService.transitionWithinTransaction(tx, backupOperatorId, {
            targetId: target.id,
            action: 'SUSPEND',
            expectedStatus: 'ACTIVE',
            reasonCode: 'SECURITY',
          }),
        ),
      ).rejects.toThrow('Insufficient administrative permissions');
    };
    try {
      await prisma.adminMembership.delete({ where: { userId: backupOperatorId } });
      await deny();
      await prisma.adminMembership.create({
        data: {
          userId: backupOperatorId,
          role: 'ADMIN',
          status: 'PENDING_REVIEW',
          origin: 'LEGACY_ADMIN_INVENTORY',
        },
      });
      await deny();
      await prisma.adminMembership.delete({ where: { userId: backupOperatorId } });
      await grantFixtureMembership(backupOperatorId, 'ADMIN');
      await deny();
      await prisma.adminMembership.update({
        where: { userId: backupOperatorId },
        data: { role: 'MODERATOR' },
      });
      await deny();
      await prisma.adminMembership.update({
        where: { userId: backupOperatorId },
        data: {
          role: 'SUPER_ADMIN',
          status: 'REVOKED',
          revokedAt: new Date(),
          revokedById: plainAdminId,
        },
      });
      await deny();
      expect((await membership()).status).toBe('REVOKED');
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: target.id },
          select: { status: true, authInvalidatedAt: true },
        }),
      ).toEqual({ status: 'ACTIVE', authInvalidatedAt: null });
      expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(
        0,
      );
    } finally {
      await prisma.adminMembership.deleteMany({ where: { userId: backupOperatorId } });
      await grantFixtureMembership(backupOperatorId);
    }
  });

  it('protects every active persisted SUPER_ADMIN beyond the allowlist under concurrent status commands', async () => {
    // A persisted staff facet need not have the legacy ADMIN role.
    const target = await seed('ATHLETE');
    await grantFixtureMembership(target.id);
    const now = new Date();
    await sessionStore.createSession({
      id: randomBytes(32).toString('hex'),
      userId: target.id,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000),
    });
    const results = await Promise.allSettled(
      [operatorId, backupOperatorId].map((actorId) =>
        statusService.transition(actorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
      ),
    );
    expect(results).toEqual([
      {
        status: 'rejected',
        reason: expect.objectContaining({ message: 'Suspending a Super Admin is not allowed' }),
      },
      {
        status: 'rejected',
        reason: expect.objectContaining({ message: 'Suspending a Super Admin is not allowed' }),
      },
    ]);
    await expect(
      prisma.$transaction((tx) =>
        statusService.transitionWithinTransaction(tx, operatorId, {
          targetId: target.id,
          action: 'SUSPEND',
          expectedStatus: 'ACTIVE',
          reasonCode: 'SECURITY',
        }),
      ),
    ).rejects.toThrow('Suspending a Super Admin is not allowed');
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: target.id },
        select: { status: true, authInvalidatedAt: true },
      }),
    ).toEqual({ status: 'ACTIVE', authInvalidatedAt: null });
    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(1);
    expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(0);
  });

  it('fails closed while target membership promotion holds a row lock, then protects the committed role', async () => {
    const target = await seed('ATHLETE');
    await grantFixtureMembership(target.id, 'ADMIN');
    const locked = transactionGate();
    const release = transactionGate();
    // Synthetic competing membership writer. No runtime grant endpoint exists.
    const promotion = prisma.$transaction(
      async (tx) => {
        await tx.adminMembership.update({
          where: { userId: target.id },
          data: { role: 'SUPER_ADMIN' },
        });
        locked.resolve();
        await release.promise;
      },
      { timeout: 10_000 },
    );
    try {
      await Promise.race([locked.promise, promotion]);
      await expect(
        statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
      ).rejects.toThrow();
    } finally {
      release.resolve();
      await promotion;
    }
    await expect(
      statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
    ).rejects.toThrow('Suspending a Super Admin is not allowed');
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: target.id },
        select: { status: true, authInvalidatedAt: true },
      }),
    ).toEqual({ status: 'ACTIVE', authInvalidatedAt: null });
    expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(0);
  }, 20_000);

  it('fails closed on contested operator membership and rechecks committed revocation', async () => {
    const target = await seed('ATHLETE');
    const locked = transactionGate();
    const release = transactionGate();
    const revocation = prisma.$transaction(
      async (tx) => {
        await tx.adminMembership.update({
          where: { userId: backupOperatorId },
          data: { status: 'REVOKED', revokedAt: new Date(), revokedById: plainAdminId },
        });
        locked.resolve();
        await release.promise;
      },
      { timeout: 10_000 },
    );
    try {
      try {
        await Promise.race([locked.promise, revocation]);
        await expect(
          statusService.transition(backupOperatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
        ).rejects.toThrow();
      } finally {
        release.resolve();
        await revocation;
      }
      await expect(
        statusService.transition(backupOperatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
      ).rejects.toThrow('Insufficient administrative permissions');
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: target.id },
          select: { status: true, authInvalidatedAt: true },
        }),
      ).toEqual({ status: 'ACTIVE', authInvalidatedAt: null });
      expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(
        0,
      );
    } finally {
      await prisma.adminMembership.update({
        where: { userId: backupOperatorId },
        data: { status: 'ACTIVE', revokedAt: null, revokedById: null },
      });
    }
  }, 20_000);

  it('never revives lingering cookie/refresh credentials when reactivating a legacy suspended account', async () => {
    const target = await seed('ATHLETE');
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: target.email, password });
    expect(login.status).toBe(200);
    const raw = login.headers['set-cookie'];
    const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const cookie = cookies
      .map((c) => c.split(';', 1)[0] ?? '')
      .find((c) => c.startsWith('__Host-sid='))!;
    expect(cookie).toBeTruthy();
    const pair = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: target.email, password });
    expect(pair.status).toBe(200);

    // Simulate a historical/externally set state without prior token cleanup.
    await prisma.user.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    expect(await prisma.session.count({ where: { userId: target.id } })).toBeGreaterThan(0);
    expect(
      await prisma.refreshToken.count({ where: { userId: target.id, revoked: false } }),
    ).toBeGreaterThan(0);

    await expect(
      statusService.transition(operatorId, target.id, 'REACTIVATE', 'SUSPENDED', 'SECURITY'),
    ).resolves.toEqual({ kind: 'changed', status: 'ACTIVE' });

    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: target.id, revoked: false } })).toBe(
      0,
    );
    expect(
      await prisma.refreshTokenFamily.count({ where: { userId: target.id, revokedAt: null } }),
    ).toBe(0);
    await assertDeniedAfterRevocation(
      target.id,
      cookie,
      pair.body.accessToken,
      pair.body.refreshToken,
    );
  }, 20_000);

  it('prevents modification and removal of committed audit rows', async () => {
    const target = await seed('ATHLETE');
    await statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'POLICY');
    const event = await prisma.adminAccountStatusAudit.findFirstOrThrow({
      where: { targetId: target.id },
    });
    await expect(
      prisma.$executeRaw`UPDATE "admin_account_status_audit" SET "reason_code" = 'SECURITY' WHERE "id" = ${event.id}`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`DELETE FROM "admin_account_status_audit" WHERE "id" = ${event.id}`,
    ).rejects.toThrow();
    expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(1);
  });

  it('rolls back account updates and credential revocation if audit insert fails', async () => {
    const target = await seed('ATHLETE');
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: target.email, password });
    expect(login.status).toBe(200);
    expect(await prisma.session.count({ where: { userId: target.id } })).toBeGreaterThan(0);

    // The test-only rejection is scoped to this UUID to avoid other E2E workers.
    const triggerName = 'test_audit_reject_' + target.id.replaceAll('-', '_');
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "${triggerName}"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.target_id = '${target.id}' THEN RAISE EXCEPTION 'injected audit failure'; END IF;
      RETURN NEW; END; $$`);
    try {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "admin_account_status_audit"
        FOR EACH ROW EXECUTE FUNCTION "${triggerName}"()`);
      await expect(
        statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
      ).rejects.toThrow();
      const account = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
      expect(account.status).toBe('ACTIVE');
      expect(account.authInvalidatedAt).toBeNull();
      expect(await prisma.session.count({ where: { userId: target.id } })).toBeGreaterThan(0);
      expect(await prisma.adminAccountStatusAudit.count({ where: { targetId: target.id } })).toBe(
        0,
      );
    } finally {
      await prisma.$executeRawUnsafe(
        `DROP TRIGGER IF EXISTS "${triggerName}" ON "admin_account_status_audit"`,
      );
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${triggerName}"()`);
    }
  }, 20_000);

  it('serializes a session insert racing against suspension using one user-row lock', async () => {
    const target = await seed('ATHLETE');
    const now = new Date();
    const record: SessionRecord = {
      id: randomBytes(32).toString('hex'),
      userId: target.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 3600_000),
      lastActiveAt: now,
    };
    const [suspend, insert] = await Promise.allSettled([
      statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
      sessionStore.createSession(record),
    ]);
    expect(suspend.status).toBe('fulfilled');
    if (suspend.status === 'fulfilled') {
      expect(suspend.value.status).toBe('SUSPENDED');
    }
    expect(['fulfilled', 'rejected']).toContain(insert.status);
    // If insert wins, suspension deletes it; if suspension wins, insert fails.
    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(0);
  }, 20_000);

  it('serializes refresh family creation against suspend + tombstone revocation', async () => {
    const target = await seed('ATHLETE');
    const now = new Date();
    const token: RefreshTokenRecord = {
      id: randomBytes(32).toString('hex'),
      familyId: randomBytes(32).toString('hex'),
      userId: target.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 3600_000),
      familyExpiresAt: new Date(now.getTime() + 7 * 86400_000),
      claims: { amr: ['pwd'] },
    };
    const [suspend, insert] = await Promise.allSettled([
      statusService.transition(operatorId, target.id, 'SUSPEND', 'ACTIVE', 'SECURITY'),
      tokenStore.saveRefreshToken(token),
    ]);
    expect(suspend.status).toBe('fulfilled');
    if (suspend.status === 'fulfilled') expect(suspend.value.status).toBe('SUSPENDED');
    expect(['fulfilled', 'rejected']).toContain(insert.status);
    expect(
      await prisma.refreshToken.count({
        where: { userId: target.id, revoked: false },
      }),
    ).toBe(0);
    expect(
      await prisma.refreshTokenFamily.count({
        where: { userId: target.id, revokedAt: null },
      }),
    ).toBe(0);
  }, 20_000);
});
