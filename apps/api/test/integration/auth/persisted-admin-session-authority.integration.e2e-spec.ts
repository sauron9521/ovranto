import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ADMIN_SESSION_ABSOLUTE_TTL_MS,
  ADMIN_SESSION_IDLE_TTL_MS,
} from '../../../src/common/auth/admin-session-lifetime.policy.js';
import { enableUriVersioning } from '../../../src/common/http/uri-versioning.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { PersistedAdminSessionAuthorityService } from '../../../src/core/authentication/services/persisted-admin-session-authority.service.js';
import {
  isPersistedAdminPendingRecord,
  persistedAdminPendingMetadata,
  persistedAdminTotpMetadata,
} from '../../../src/core/authentication/policies/persisted-admin-session.policy.js';
import { persistedAdminPendingScope } from '../../../src/core/authentication/stores/persisted-admin-pending-scope.js';
import { toSessionRecord } from '../../../src/core/authentication/mappers/auth-session.mapper.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Persisted Admin session authority (internal PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let service: PersistedAdminSessionAuthorityService;
  const ids: string[] = [];
  let grantorId: string;
  const required = ['admin.console.read', 'admin.roles.assign'] as const;

  async function account(role: 'ATHLETE' | 'ADMIN') {
    const id = randomUUID();
    await prisma.user.create({
      data: { id, email: `session-fence-${id}@example.test`, role, passwordHash: 'fixture-only' },
    });
    ids.push(id);
    return id;
  }

  async function fixture(role: 'ATHLETE' | 'ADMIN' = 'ATHLETE') {
    const userId = await account(role);
    const membership = await prisma.adminMembership.create({
      data: {
        userId,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: grantorId,
      },
    });
    // Synthetic persisted assurance fixture, not actual TOTP proof or live issuance.
    await prisma.mfaAuthenticator.create({
      data: { userId, secret: 'fixture-only', confirmed: true },
    });
    const token = randomBytes(32).toString('base64url');
    const sessionId = createHash('sha256').update(token).digest('base64url');
    const now = new Date();
    await prisma.session.create({
      data: {
        id: sessionId,
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        mfa: 'verified',
        metadata: persistedAdminTotpMetadata(membership.sessionEpoch),
      },
    });
    return { userId, sessionId, token, membership };
  }

  beforeAll(async () => {
    useTestDatabase();
    const { AppModule } = await import('../../../src/app.module.js');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    enableUriVersioning(app);
    await app.init();
    prisma = app.get(PrismaService);
    app
      .get(ConfigService)
      .set('MFA_ENCRYPTION_KEYS', createHash('sha256').update('fixture key').digest('base64url'));
    service = app.get(PersistedAdminSessionAuthorityService);
    grantorId = await account('ADMIN');
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && ids.length) {
        await prisma.adminMembership.deleteMany({ where: { userId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  const permits = (principal: { userId: string; sessionId: string }) =>
    prisma.$transaction((tx) => service.permits(tx, principal, required));

  it('selects only the exact pending owner, purpose, flow and epoch in PostgreSQL', async () => {
    const userId = await account('ADMIN');
    const otherId = await account('ATHLETE');
    const membership = await prisma.adminMembership.create({
      data: { userId, origin: 'LEGACY_ADMIN_INVENTORY' },
    });
    const epoch = membership.sessionEpoch;
    const pending = persistedAdminPendingMetadata(epoch);
    const now = new Date();
    const base = {
      userId,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      mfa: 'pending',
      metadata: pending,
    };
    const matching = await prisma.session.create({ data: { ...base, id: randomUUID() } });
    const sameOwnerOther = await prisma.session.create({ data: { ...base, id: randomUUID() } });
    const otherOwner = await prisma.session.create({
      data: { ...base, id: randomUUID(), userId: otherId },
    });
    const select = (id: string, owner = userId, expectedEpoch = epoch) =>
      prisma.session.findFirst({ where: persistedAdminPendingScope(id, owner, expectedEpoch) });
    expect(await select(matching.id)).toEqual(matching);
    expect(await select(sameOwnerOther.id)).toEqual(sameOwnerOther);
    expect(await select(otherOwner.id)).toBeNull();
    expect(await select(matching.id, otherId)).toBeNull();
    expect(await select(matching.id, userId, randomUUID())).toBeNull();
    expect(await select(randomUUID())).toBeNull();

    for (const metadata of [
      { purpose: 'web', adminMfaFlow: 'membership-v2', adminMembershipEpoch: epoch },
      { purpose: 'admin', adminMfaFlow: 'challenge-v1', adminMembershipEpoch: epoch },
      { purpose: 'admin', adminMfaFlow: 'membership-v2' },
      { ...pending, adminMembershipEpoch: null },
      { ...pending, adminMembershipEpoch: [epoch] },
      { ...pending, adminMembershipEpoch: randomUUID() },
    ]) {
      const row = await prisma.session.create({ data: { ...base, id: randomUUID(), metadata } });
      expect(await select(row.id)).toBeNull();
    }

    const verified = await prisma.session.create({
      data: {
        ...base,
        id: randomUUID(),
        mfa: 'verified',
        metadata: persistedAdminTotpMetadata(epoch),
      },
    });
    expect(await select(verified.id)).toBeNull();
    const ordinary = await prisma.session.create({
      data: { ...base, id: randomUUID(), mfa: null, metadata: { purpose: 'web' } },
    });
    expect(await select(ordinary.id)).toBeNull();

    // The SQL filter is not proof of valid pending assurance. Additional
    // malformed provenance must be denied by the separate classifier.
    for (const metadata of [
      { ...pending, adminMfaMethod: 'totp' },
      { ...pending, adminRecoveryFence: null },
    ]) {
      const row = await prisma.session.create({ data: { ...base, id: randomUUID(), metadata } });
      const selected = await select(row.id);
      expect(selected).not.toBeNull();
      expect(isPersistedAdminPendingRecord(toSessionRecord(selected!), epoch)).toBe(false);
    }
    expect(isPersistedAdminPendingRecord(toSessionRecord(matching), epoch)).toBe(true);
    // A pending inventory membership and matching metadata are not permission.
    expect(await permits({ userId, sessionId: matching.id })).toBe(false);
  });

  it('does not match an old pending epoch after a membership update', async () => {
    const userId = await account('ADMIN');
    const membership = await prisma.adminMembership.create({
      data: { userId, origin: 'LEGACY_ADMIN_INVENTORY' },
    });
    const now = new Date();
    const row = await prisma.session.create({
      data: {
        id: randomUUID(),
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        mfa: 'pending',
        metadata: persistedAdminPendingMetadata(membership.sessionEpoch),
      },
    });
    expect(
      await prisma.session.findFirst({
        where: persistedAdminPendingScope(row.id, userId, membership.sessionEpoch),
      }),
    ).not.toBeNull();
    const updated = await prisma.adminMembership.update({
      where: { userId },
      data: { role: 'ADMIN' },
    });
    expect(updated.sessionEpoch).not.toBe(membership.sessionEpoch);
    expect(
      await prisma.session.findFirst({
        where: persistedAdminPendingScope(row.id, userId, updated.sessionEpoch),
      }),
    ).toBeNull();
    expect(isPersistedAdminPendingRecord(toSessionRecord(row), updated.sessionEpoch)).toBe(false);
    expect(await prisma.session.findUnique({ where: { id: row.id } })).toEqual(row);
  });

  it('requires current persisted authority and the exact stored verified session', async () => {
    const principal = await fixture();
    expect(await permits(principal)).toBe(true);
    expect(await permits({ ...principal, userId: grantorId })).toBe(false);
    expect(await permits({ ...principal, sessionId: randomUUID() })).toBe(false);
    await prisma.mfaAuthenticator.update({
      where: { userId: principal.userId },
      data: { confirmed: false },
    });
    expect(await permits(principal)).toBe(false);
    await prisma.mfaAuthenticator.update({
      where: { userId: principal.userId },
      data: { confirmed: true },
    });
    await prisma.session.update({
      where: { id: principal.sessionId },
      data: {
        metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1', adminMfaMethod: 'totp' },
      },
    });
    expect(await permits(principal)).toBe(false);
  });

  it('invalidates an old session even on same-role raw updates and regrant', async () => {
    const principal = await fixture('ADMIN');
    expect(await permits(principal)).toBe(true);
    await prisma.$executeRaw`UPDATE admin_memberships SET role = role WHERE user_id = ${principal.userId}`;
    const afterUpdate = await prisma.adminMembership.findUniqueOrThrow({
      where: { userId: principal.userId },
    });
    expect(afterUpdate.sessionEpoch).not.toBe(principal.membership.sessionEpoch);
    expect(await permits(principal)).toBe(false);
    await prisma.adminMembership.update({
      where: { userId: principal.userId },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedById: grantorId,
      },
    });
    expect(await permits(principal)).toBe(false);
    const regrant = await prisma.adminMembership.update({
      where: { userId: principal.userId },
      data: {
        status: 'ACTIVE',
        revokedAt: null,
        revokedById: null,
        sessionEpoch: principal.membership.sessionEpoch,
      },
    });
    expect(regrant.sessionEpoch).not.toBe(principal.membership.sessionEpoch);
    expect(await permits(principal)).toBe(false);
    expect(await prisma.$transaction((tx) => service.recordActivity(tx, principal.sessionId))).toBe(
      false,
    );
  });

  it('never reuses an explicitly supplied epoch when replacing a row', async () => {
    const principal = await fixture();
    await prisma.adminMembership.delete({ where: { userId: principal.userId } });
    const replacement = await prisma.adminMembership.create({
      data: {
        userId: principal.userId,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: grantorId,
        sessionEpoch: principal.membership.sessionEpoch,
      },
    });
    expect(replacement.sessionEpoch).not.toBe(principal.membership.sessionEpoch);
    expect(await permits(principal)).toBe(false);
  });

  it('rejects current account suspension and credential fence', async () => {
    const principal = await fixture();
    await prisma.user.update({ where: { id: principal.userId }, data: { status: 'SUSPENDED' } });
    expect(await permits(principal)).toBe(false);
    expect(await service.revokeAll(principal.sessionId)).toBe(false);
    await prisma.user.update({
      where: { id: principal.userId },
      data: {
        status: 'ACTIVE',
        authInvalidatedAt: new Date(),
      },
    });
    expect(await permits(principal)).toBe(false);
    expect(await service.revokeAll(principal.sessionId)).toBe(false);
  });

  it('serializes owner-wide revocation across browsers and preserves other session realms', async () => {
    const actor = await fixture('ADMIN');
    const other = await fixture('ADMIN');
    const { createdAt, lastActiveAt, expiresAt } = await prisma.session.findUniqueOrThrow({
      where: { id: actor.sessionId },
    });
    const base = { userId: actor.userId, createdAt, lastActiveAt, expiresAt };
    const pendingId = randomUUID();
    const secondId = randomUUID();
    const ordinaryId = randomUUID();
    const legacyId = randomUUID();
    await prisma.session.createMany({
      data: [
        {
          ...base,
          id: pendingId,
          mfa: 'pending',
          metadata: persistedAdminPendingMetadata(actor.membership.sessionEpoch),
        },
        {
          ...base,
          id: secondId,
          mfa: 'verified',
          metadata: persistedAdminTotpMetadata(actor.membership.sessionEpoch),
        },
        { ...base, id: ordinaryId, metadata: { purpose: 'web' } },
        { ...base, id: legacyId, metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1' } },
      ],
    });

    expect(await service.revokeAll(pendingId)).toBe(false);
    const results = await Promise.all([
      service.revokeAll(actor.sessionId),
      service.revokeAll(secondId),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const remaining = await prisma.session.findMany({
      where: { userId: actor.userId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    expect(remaining.map(({ id }) => id)).toEqual([ordinaryId, legacyId].sort());
    expect(await permits(other)).toBe(true);
  });

  it('retains owner, membership and exact session locks and denies contention', async () => {
    const principal = await fixture();
    await prisma.$transaction(
      async (tx) => {
        expect(await service.permits(tx, principal, required)).toBe(true);
        for (const table of ['users', 'admin_memberships', 'sessions'] as const) {
          await expect(
            prisma.$transaction(async (other) => {
              if (table === 'users')
                await other.$queryRaw`SELECT id FROM users WHERE id = ${principal.userId} FOR UPDATE NOWAIT`;
              else if (table === 'admin_memberships')
                await other.$queryRaw`SELECT user_id FROM admin_memberships WHERE user_id = ${principal.userId} FOR UPDATE NOWAIT`;
              else
                await other.$queryRaw`SELECT id FROM sessions WHERE id = ${principal.sessionId} FOR UPDATE NOWAIT`;
            }),
          ).rejects.toThrow();
        }
      },
      { timeout: 10_000 },
    );
    await prisma.$transaction(
      async (holder) => {
        await holder.$queryRaw`SELECT id FROM sessions WHERE id = ${principal.sessionId} FOR UPDATE`;
        expect(
          await prisma.$transaction((tx) =>
            service.permits(tx, principal, required, 'skip-locked'),
          ),
        ).toBe(false);
        await holder.session.delete({ where: { id: principal.sessionId } });
      },
      { timeout: 10_000 },
    );
    expect(await permits(principal)).toBe(false);
  });

  it('serializes concurrent activity updates without moving the absolute expiry', async () => {
    const principal = await fixture();
    const where = { id: principal.sessionId };
    const now = Date.now();
    const expiresAt = new Date(now + 60_000);
    const createdAt = new Date(expiresAt.getTime() - ADMIN_SESSION_ABSOLUTE_TTL_MS);
    const lastActiveAt = new Date(now - 120_000);
    await prisma.session.update({ where, data: { createdAt, lastActiveAt, expiresAt } });
    expect(await permits(principal)).toBe(true);
    expect(await prisma.session.findUniqueOrThrow({ where })).toMatchObject({ lastActiveAt });

    const activity = () => prisma.$transaction((tx) => service.recordActivity(tx, where.id));
    expect(await Promise.all([activity(), activity()])).toEqual([true, true]);
    const renewed = await prisma.session.findUniqueOrThrow({ where });
    expect(renewed.lastActiveAt.getTime()).toBeGreaterThanOrEqual(now);
    expect(renewed).toMatchObject({ createdAt, expiresAt });
    expect(await activity()).toBe(true);
    expect(await prisma.session.findUniqueOrThrow({ where })).toEqual(renewed);
  });

  it.each([
    {
      deadline: 'idle',
      age: ADMIN_SESSION_IDLE_TTL_MS + 120_000,
      idle: ADMIN_SESSION_IDLE_TTL_MS,
      ttl: 60_000,
    },
    { deadline: 'absolute', age: ADMIN_SESSION_ABSOLUTE_TTL_MS, idle: 120_000, ttl: 60_000 },
    { deadline: 'stored', age: 120_000, idle: 120_000, ttl: 0 },
  ])('rejects activity after the $deadline deadline', async ({ age, idle, ttl }) => {
    const principal = await fixture();
    const where = { id: principal.sessionId };
    const now = Date.now();
    const lastActiveAt = new Date(now - idle);
    await prisma.session.update({
      where,
      data: { createdAt: new Date(now - age), lastActiveAt, expiresAt: new Date(now + ttl) },
    });
    expect(await prisma.$transaction((tx) => service.recordActivity(tx, where.id))).toBe(false);
    expect(await prisma.session.findUniqueOrThrow({ where })).toMatchObject({ lastActiveAt });
  });

  it('keeps future-format sessions out of both live cookie realms', async () => {
    const principal = await fixture('ADMIN');
    expect(await permits(principal)).toBe(true);
    const admin = await request(app.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', `__Host-admin-sid=${principal.token}`);
    expect(admin.status).toBe(401);
    const ordinary = await request(app.getHttpServer())
      .get('/users/me')
      .set('Cookie', `__Host-sid=${principal.token}`);
    expect(ordinary.status).toBe(401);
    await request(app.getHttpServer())
      .post('/v1/auth/admin-session/activity')
      .set('Cookie', `__Host-admin-sid=${principal.token}`)
      .expect(404);
  });
});
