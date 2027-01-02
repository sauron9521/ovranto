import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { guardAdminMembershipTransition } from '../../../src/core/accounts/repositories/admin-membership-transition.guard.js';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Internal membership transition precondition (PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let grantor: string;
  const ids: string[] = [];

  async function account(role: 'ADMIN' | 'ATHLETE' = 'ADMIN') {
    const id = randomUUID();
    ids.push(id);
    await prisma.user.create({
      data: {
        id,
        email: `staff-transition-${id}@example.test`,
        role,
        passwordHash: 'fixture-only',
      },
    });
    return id;
  }

  async function membership(
    userId: string,
    role: 'SUPER_ADMIN' | 'ADMIN' | 'MODERATOR' = 'SUPER_ADMIN',
  ) {
    return prisma.adminMembership.create({
      data: {
        userId,
        role,
        status: 'ACTIVE',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: grantor,
      },
    });
  }

  function revoke(target: Awaited<ReturnType<typeof membership>>) {
    return {
      targetId: target.userId,
      expectedRole: target.role,
      expectedEpoch: target.sessionEpoch,
      action: 'REVOKE',
    };
  }

  beforeAll(async () => {
    useTestDatabase();
    const module = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    grantor = await account();
  }, 20_000);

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

  it('requires both legacy operator and current active persisted role before target disclosure', async () => {
    const actor = await account();
    const target = await membership(await account(), 'ADMIN');
    const missing = { ...revoke(target), targetId: randomUUID() };
    const check = (caller: string, input: unknown, config: unknown) =>
      prisma.$transaction((tx) => guardAdminMembershipTransition(tx, caller, input, config));
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 403 });
    await prisma.adminMembership.create({
      data: { userId: actor, origin: 'LEGACY_ADMIN_INVENTORY' },
    });
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 403 });
    await prisma.adminMembership.delete({ where: { userId: actor } });
    await membership(actor, 'ADMIN');
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 403 });
    await prisma.adminMembership.update({
      where: { userId: actor },
      data: { role: 'SUPER_ADMIN' },
    });
    await expect(check(actor, missing, grantor)).rejects.toMatchObject({ status: 403 });
    await expect(check(actor, missing, `${actor},invalid`)).rejects.toMatchObject({ status: 403 });
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 404 });
    await prisma.user.update({ where: { id: actor }, data: { role: 'ATHLETE' } });
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 403 });
    await prisma.user.update({
      where: { id: actor },
      data: { role: 'ADMIN', status: 'SUSPENDED' },
    });
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 403 });
    await prisma.user.update({
      where: { id: actor },
      data: { status: 'ACTIVE', deletedAt: new Date() },
    });
    await expect(check(actor, missing, actor)).rejects.toMatchObject({ status: 403 });
  });

  it('rejects self-target, stale epochs, role mismatches and inactive target role changes without writing', async () => {
    const actor = await membership(await account());
    const target = await membership(await account('ATHLETE'), 'ADMIN');
    const check = (input: unknown) =>
      prisma.$transaction((tx) =>
        guardAdminMembershipTransition(tx, actor.userId, input, actor.userId),
      );

    await expect(
      check({ ...revoke(actor), targetId: actor.userId.toUpperCase() }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      check({ ...revoke(actor), action: 'CHANGE_ROLE', newRole: 'ADMIN' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(check({ ...revoke(target), expectedEpoch: randomUUID() })).rejects.toMatchObject({
      status: 409,
    });
    await expect(check({ ...revoke(target), expectedRole: 'MODERATOR' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      check({ ...revoke(target), action: 'CHANGE_ROLE', newRole: 'ADMIN' }),
    ).rejects.toMatchObject({ status: 409 });
    const change = { ...revoke(target), action: 'CHANGE_ROLE', newRole: 'MODERATOR' };
    await expect(check(change)).resolves.toEqual(change);
    await expect(check(revoke(target))).resolves.toEqual(revoke(target));
    expect(await prisma.adminMembership.findUnique({ where: { userId: target.userId } })).toEqual(
      target,
    );
    await prisma.user.update({ where: { id: target.userId }, data: { status: 'SUSPENDED' } });
    await expect(check(change)).rejects.toMatchObject({ status: 409 });
    await expect(check(revoke(target))).resolves.toEqual(revoke(target));

    // A same-role raw update rotates the epoch, so an old intent cannot be replayed.
    const refreshed = await prisma.adminMembership.update({
      where: { userId: target.userId },
      data: { role: target.role },
    });
    expect(refreshed.sessionEpoch).not.toBe(target.sessionEpoch);
    await expect(check(revoke(target))).rejects.toMatchObject({ status: 409 });
    await prisma.adminMembership.update({
      where: { userId: target.userId },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: actor.userId },
    });
    await expect(check(revoke(refreshed))).rejects.toMatchObject({ status: 409 });
    const pending = await account();
    await prisma.adminMembership.create({
      data: { userId: pending, origin: 'LEGACY_ADMIN_INVENTORY' },
    });
    await expect(check({ ...revoke(target), targetId: pending })).rejects.toMatchObject({
      status: 409,
    });
    await expect(check({ ...revoke(target), targetId: await account() })).rejects.toMatchObject({
      status: 409,
    });
  });

  it('retains both membership locks and rejects independent membership contention', async () => {
    const actor = await membership(await account());
    const target = await membership(await account(), 'ADMIN');
    const guard = () =>
      prisma.$transaction((tx) =>
        guardAdminMembershipTransition(tx, actor.userId, revoke(target), actor.userId),
      );
    const lock = (id: string) =>
      prisma.$transaction(
        (tx) =>
          tx.$queryRaw`SELECT "user_id" FROM "admin_memberships" WHERE "user_id" = ${id} FOR UPDATE NOWAIT`,
      );

    await prisma.$transaction(
      async (tx) => {
        await guardAdminMembershipTransition(tx, actor.userId, revoke(target), actor.userId);
        await expect(lock(actor.userId)).rejects.toMatchObject({ code: 'P2010' });
        await expect(lock(target.userId)).rejects.toMatchObject({ code: 'P2010' });
      },
      { timeout: 15_000 },
    );

    for (const id of [actor.userId, target.userId]) {
      await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "user_id" FROM "admin_memberships" WHERE "user_id" = ${id} FOR UPDATE`;
          await expect(guard()).rejects.toMatchObject({ code: 'P2010' });
        },
        { timeout: 15_000 },
      );
    }
    await expect(guard()).resolves.toEqual(revoke(target));
  });

  it.each(['REVOKE', 'CHANGE_ROLE'] as const)(
    'opposing %s transactions cannot both remove the other Super Admin',
    async (action) => {
      const first = await membership(await account());
      const second = await membership(await account());
      const config = `${first.userId},${second.userId}`;
      const intent = (target: typeof first) =>
        action === 'REVOKE' ? revoke(target) : { ...revoke(target), action, newRole: 'ADMIN' };
      const opposite = () =>
        prisma.$transaction((tx) =>
          guardAdminMembershipTransition(tx, second.userId, intent(first), config),
        );
      await prisma.$transaction(
        async (tx) => {
          await guardAdminMembershipTransition(tx, first.userId, intent(second), config);
          // The other transaction must fail on NOWAIT rather than authorize using stale state.
          await expect(opposite()).rejects.toMatchObject({ code: 'P2010' });
          // Test fixture only: model a future conditional writer while retaining the locks.
          const result = await tx.adminMembership.updateMany({
            where: {
              userId: second.userId,
              role: second.role,
              status: 'ACTIVE',
              sessionEpoch: second.sessionEpoch,
            },
            data:
              action === 'REVOKE'
                ? { status: 'REVOKED', revokedAt: new Date(), revokedById: first.userId }
                : { role: 'ADMIN' },
          });
          expect(result.count).toBe(1);
        },
        { timeout: 15_000 },
      );
      await expect(opposite()).rejects.toMatchObject({ status: 403 });
      expect(
        await prisma.adminMembership.count({
          where: {
            userId: { in: [first.userId, second.userId] },
            role: 'SUPER_ADMIN',
            status: 'ACTIVE',
          },
        }),
      ).toBe(1);
    },
  );
});
