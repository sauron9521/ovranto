import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { legacyMembershipPermitsLockedOwner } from '#common/rbac/legacy-admin-membership.policy';
import { mutateAdminMembershipWithinTransaction } from '../../../src/core/accounts/repositories/admin-membership-mutation.js';
import type { Prisma, AdminMembership } from '#prisma/client';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Internal audited membership writer (PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let grantor: string;
  const ids: string[] = [];

  async function account(role: 'ADMIN' | 'ATHLETE' = 'ADMIN') {
    const id = randomUUID();
    ids.push(id);
    await prisma.user.create({
      data: { id, email: `staff-mutation-${id}@example.test`, role, passwordHash: 'fixture-only' },
    });
    return id;
  }

  async function membership(userId: string, role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN') {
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

  const grant = (targetId: string) => ({
    targetId,
    action: 'GRANT',
    newRole: 'ADMIN',
    expected: null,
  });
  const revoke = (m: AdminMembership) => ({
    targetId: m.userId,
    action: 'REVOKE',
    expectedRole: m.role,
    expectedEpoch: m.sessionEpoch,
  });
  const change = (m: AdminMembership) => ({
    ...revoke(m),
    action: 'CHANGE_ROLE',
    newRole: 'MODERATOR',
  });
  const expected = (m: AdminMembership) => ({
    status: m.status,
    role: m.role,
    epoch: m.sessionEpoch,
  });
  const run = (actor: string, target: string, intent: unknown, config = actor) =>
    prisma.$transaction((tx) =>
      mutateAdminMembershipWithinTransaction(
        tx,
        actor,
        target,
        { intent, reasonCode: 'SECURITY' },
        config,
      ),
    );
  const read = async (id: string) =>
    prisma.adminMembership.findUniqueOrThrow({ where: { userId: id } });
  const audit = (targetId: string) =>
    prisma.adminMembershipAudit.findMany({
      where: { targetId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });

  async function session(userId: string, metadata: Prisma.InputJsonObject, mfa?: string) {
    const id = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const now = new Date();
    await prisma.session.create({
      data: {
        id,
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        metadata,
        mfa,
      },
    });
    return id;
  }

  beforeAll(async () => {
    useTestDatabase();
    const mod = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    grantor = await account();
  }, 20_000);

  afterAll(async () => {
    try {
      // Audit is append-only and deliberately left in the disposable database.
      if (prisma && ids.length) {
        await prisma.adminMembership.deleteMany({ where: { userId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it('grants, changes, revokes and regrants with exact durable history, scoped session deletion and epoch rotation', async () => {
    const actor = (await membership(await account())).userId;
    const target = await account('ATHLETE');
    const ordinary = await session(target, { purpose: 'user' });
    const unrelated = await session(actor, { purpose: 'admin' }, 'verified');
    const adminSessions = async () => {
      await session(target, { purpose: 'admin' }, 'pending');
      await session(target, { purpose: 'admin', adminMfaFlow: 'fixture' }, 'verified');
    };
    await adminSessions();
    const first = await run(actor, target, grant(target));
    expect(first).toMatchObject({ status: 'ACTIVE', role: 'ADMIN' });
    let m = await read(target);
    expect(m).toMatchObject({ origin: 'EXPLICIT_ASSIGNMENT', grantedById: actor, revokedAt: null });
    const initialEpoch = m.sessionEpoch;
    await adminSessions();
    const second = await run(actor, target, change(m));
    m = await read(target);
    expect(m.sessionEpoch).not.toBe(initialEpoch);
    expect(m.role).toBe('MODERATOR');
    await adminSessions();
    const third = await run(actor, target, revoke(m));
    const revoked = await read(target);
    expect(revoked).toMatchObject({ role: 'MODERATOR', status: 'REVOKED', revokedById: actor });
    expect(revoked.sessionEpoch).not.toBe(m.sessionEpoch);
    await adminSessions();
    const fourth = await run(actor, target, { ...grant(target), expected: expected(revoked) });
    const regranted = await read(target);
    expect(regranted).toMatchObject({
      status: 'ACTIVE',
      role: 'ADMIN',
      grantedById: actor,
      revokedAt: null,
      revokedById: null,
    });
    expect(regranted.sessionEpoch).not.toBe(revoked.sessionEpoch);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: target }, select: { role: true } }),
    ).toEqual({ role: 'ATHLETE' });
    const events = await audit(target);
    expect(events).toHaveLength(4);
    const byId = new Map(events.map((e) => [e.id, e]));
    for (const [result, action, fromRole, fromStatus, toRole, toStatus] of [
      [first, 'GRANT', null, null, 'ADMIN', 'ACTIVE'],
      [second, 'CHANGE_ROLE', 'ADMIN', 'ACTIVE', 'MODERATOR', 'ACTIVE'],
      [third, 'REVOKE', 'MODERATOR', 'ACTIVE', 'MODERATOR', 'REVOKED'],
      [fourth, 'GRANT', 'MODERATOR', 'REVOKED', 'ADMIN', 'ACTIVE'],
    ] as const) {
      expect(byId.get(result.auditId)).toMatchObject({
        actorId: actor,
        targetId: target,
        action,
        fromRole,
        fromStatus,
        toRole,
        toStatus,
        reasonCode: 'SECURITY',
      });
    }
    expect(
      await prisma.session.findMany({ where: { userId: target }, select: { id: true } }),
    ).toEqual([{ id: ordinary }]);
    expect(await prisma.session.findUnique({ where: { id: unrelated } })).not.toBeNull();
    await expect(run(actor, target, revoke(revoked))).rejects.toMatchObject({ status: 409 });
    expect(await audit(target)).toHaveLength(4);
  });

  it('grants a reviewed pending inventory row only with its exact epoch; blocks ineligible targets', async () => {
    const actor = (await membership(await account())).userId;
    const target = await account();
    const pending = await prisma.adminMembership.create({
      data: { userId: target, origin: 'LEGACY_ADMIN_INVENTORY' },
    });
    await expect(run(actor, target, grant(target))).rejects.toMatchObject({ status: 409 });
    await expect(
      run(actor, target, {
        ...grant(target),
        expected: { ...expected(pending), epoch: randomUUID() },
      }),
    ).rejects.toMatchObject({ status: 409 });
    await prisma.user.update({ where: { id: target }, data: { status: 'SUSPENDED' } });
    await expect(
      run(actor, target, { ...grant(target), expected: expected(pending) }),
    ).rejects.toMatchObject({ status: 409 });
    await prisma.user.update({ where: { id: target }, data: { status: 'ACTIVE' } });
    await run(actor, target, { ...grant(target), expected: expected(pending) });
    expect(await read(target)).toMatchObject({ status: 'ACTIVE', origin: 'EXPLICIT_ASSIGNMENT' });
    expect(await audit(target)).toEqual([
      expect.objectContaining({
        fromStatus: 'PENDING_REVIEW',
        fromRole: 'ADMIN',
        toStatus: 'ACTIVE',
      }),
    ]);
  });

  it('denies self elevation, mismatched proof target and missing persisted/operator authority before writes', async () => {
    const actor = await membership(await account());
    const target = await account();
    const other = await account();
    await expect(run(actor.userId, other, grant(target))).rejects.toMatchObject({ status: 403 });
    await expect(run(actor.userId, actor.userId, change(actor))).rejects.toMatchObject({
      status: 403,
    });
    await expect(run(actor.userId, target, grant(target), other)).rejects.toMatchObject({
      status: 403,
    });
    await expect(run(other, target, grant(target))).rejects.toMatchObject({ status: 403 });
    await expect(
      run(actor.userId, target, grant(target), `${actor.userId},bad`),
    ).rejects.toMatchObject({ status: 403 });
    expect(await prisma.adminMembership.findUnique({ where: { userId: target } })).toBeNull();
    expect(await audit(target)).toHaveLength(0);
  });

  it('serializes competing absent-row grants and opposing Super Admin revocation using the actual writer', async () => {
    const first = await membership(await account());
    const second = await membership(await account());
    const target = await account();
    const config = `${first.userId},${second.userId}`;
    await prisma.$transaction(
      async (tx) => {
        await mutateAdminMembershipWithinTransaction(
          tx,
          first.userId,
          target,
          { intent: grant(target), reasonCode: 'POLICY' },
          config,
        );
        await expect(run(second.userId, target, grant(target), config)).rejects.toMatchObject({
          code: 'P2010',
        });
      },
      { timeout: 15_000 },
    );
    await expect(run(second.userId, target, grant(target), config)).rejects.toMatchObject({
      status: 409,
    });
    expect(await audit(target)).toHaveLength(1);

    await prisma.$transaction(
      async (tx) => {
        await mutateAdminMembershipWithinTransaction(
          tx,
          first.userId,
          second.userId,
          { intent: revoke(second), reasonCode: 'SECURITY' },
          config,
        );
        await expect(run(second.userId, first.userId, revoke(first), config)).rejects.toMatchObject(
          { code: 'P2010' },
        );
      },
      { timeout: 15_000 },
    );
    await expect(run(second.userId, first.userId, revoke(first), config)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      await prisma.adminMembership.count({
        where: {
          userId: { in: [first.userId, second.userId] },
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
        },
      }),
    ).toBe(1);
    expect(await audit(second.userId)).toHaveLength(1);
    expect(await audit(first.userId)).toHaveLength(0);
  });

  it('fences an older serializable snapshot across an absent-to-ACTIVE restrictive grant', async () => {
    const actor = (await membership(await account())).userId;
    const target = await account();
    const before = await prisma.user.findUniqueOrThrow({ where: { id: target } });
    let pending: Promise<unknown> | undefined;
    let blocked = false;
    try {
      await prisma.$transaction(
        async (tx) => {
          const [holder] = await tx.$queryRaw<
            Array<{ pid: number }>
          >`SELECT pg_backend_pid() AS pid`;
          await mutateAdminMembershipWithinTransaction(
            tx,
            actor,
            target,
            { intent: grant(target), reasonCode: 'POLICY' },
            actor,
          );
          pending = prisma
            .$transaction(
              async (reader) => {
                await reader.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${target} FOR SHARE`;
                return legacyMembershipPermitsLockedOwner(reader, target, 'admin.accounts.manage');
              },
              { isolationLevel: 'Serializable' },
            )
            .then(
              (value) => value,
              (error) => error,
            );
          for (let attempt = 0; attempt < 100; attempt++) {
            const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
            SELECT EXISTS(SELECT 1 FROM pg_stat_activity a
              WHERE a.datname=current_database() AND ${holder!.pid}=ANY(pg_blocking_pids(a.pid))) AS blocked
          `;
            if (state?.blocked) {
              blocked = true;
              break;
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 25));
          }
        },
        { timeout: 15_000 },
      );
      expect(blocked).toBe(true);
      expect(await pending).toMatchObject({
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
      });
      expect(await prisma.user.findUniqueOrThrow({ where: { id: target } })).toEqual(before);
      const allowed = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${target} FOR SHARE`;
        return legacyMembershipPermitsLockedOwner(tx, target, 'admin.accounts.manage');
      });
      expect(allowed).toBe(false);
    } finally {
      await pending;
    }
  }, 20_000);

  it('denies every bootstrap-target mutation while preserving the immutable receipt', async () => {
    const actor = (await membership(await account())).userId;
    const target = await account();
    const rollback = new Error('fixture bootstrap rollback');
    // Receipt slot is immutable and global; keep this fixture in a rollback-only transaction.
    await expect(
      prisma.$transaction(async (tx) => {
        const receipt = await tx.adminMembershipBootstrapReceipt.create({
          data: {
            userId: target,
            environment: 'fixture',
            databaseName: 'fixture_test',
            reviewFingerprint: 'a'.repeat(64),
            approvalDigest: 'b'.repeat(64),
          },
        });
        const bootstrap = await tx.adminMembership.create({
          data: {
            userId: target,
            role: 'SUPER_ADMIN',
            status: 'ACTIVE',
            origin: 'OPERATOR_BOOTSTRAP',
            grantedAt: receipt.occurredAt,
            bootstrapReceiptUserId: target,
          },
        });
        for (const intent of [revoke(bootstrap), change(bootstrap), grant(target)]) {
          await expect(
            mutateAdminMembershipWithinTransaction(
              tx,
              actor,
              target,
              { intent, reasonCode: 'POLICY' },
              actor,
            ),
          ).rejects.toMatchObject({ status: 409 });
        }
        expect(await tx.adminMembership.findUnique({ where: { userId: target } })).toEqual(
          bootstrap,
        );
        expect(
          await tx.adminMembershipBootstrapReceipt.findUnique({ where: { userId: target } }),
        ).toEqual(receipt);
        expect(await tx.adminMembershipAudit.count({ where: { targetId: target } })).toBe(0);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(
      await prisma.adminMembershipBootstrapReceipt.findUnique({ where: { userId: target } }),
    ).toBeNull();
  });

  it('can revoke a suspended target but denies role changes and same-role no-ops', async () => {
    const actor = (await membership(await account())).userId;
    const target = await membership(await account(), 'ADMIN');
    await expect(
      run(actor, target.userId, { ...change(target), newRole: 'ADMIN' }),
    ).rejects.toMatchObject({ status: 409 });
    await prisma.user.update({ where: { id: target.userId }, data: { status: 'SUSPENDED' } });
    await expect(run(actor, target.userId, change(target))).rejects.toMatchObject({ status: 409 });
    await run(actor, target.userId, revoke(target));
    expect(await read(target.userId)).toMatchObject({ status: 'REVOKED' });
    expect(await audit(target.userId)).toEqual([expect.objectContaining({ action: 'REVOKE' })]);
  });

  it('rolls back membership, epoch and Admin session deletion on an actual audit insert failure', async () => {
    const actor = (await membership(await account())).userId;
    const target = await membership(await account(), 'ADMIN');
    const adminSession = await session(target.userId, { purpose: 'admin' }, 'verified');
    await prisma.$executeRaw`CREATE FUNCTION br46_test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit rejection'; END; $$`;
    try {
      await prisma.$executeRaw`CREATE TRIGGER br46_test_reject_audit BEFORE INSERT ON admin_membership_audit FOR EACH ROW EXECUTE FUNCTION br46_test_reject_audit()`;
      try {
        await expect(run(actor, target.userId, revoke(target))).rejects.toThrow();
        expect(await read(target.userId)).toEqual(target);
        expect(await prisma.session.findUnique({ where: { id: adminSession } })).not.toBeNull();
        expect(await audit(target.userId)).toHaveLength(0);
      } finally {
        await prisma.$executeRaw`DROP TRIGGER br46_test_reject_audit ON admin_membership_audit`;
      }
    } finally {
      await prisma.$executeRaw`DROP FUNCTION br46_test_reject_audit()`;
    }
  });

  it('enforces append-only rows, no truncate, cross-account and transition direction in PostgreSQL', async () => {
    const actor = (await membership(await account())).userId;
    const target = await account();
    const result = await run(actor, target, grant(target));
    const event = await prisma.adminMembershipAudit.findUniqueOrThrow({
      where: { id: result.auditId },
    });
    await expect(
      prisma.adminMembershipAudit.update({
        where: { id: event.id },
        data: { reasonCode: 'POLICY' },
      }),
    ).rejects.toThrow();
    await expect(prisma.adminMembershipAudit.delete({ where: { id: event.id } })).rejects.toThrow();
    await expect(prisma.$executeRaw`TRUNCATE admin_membership_audit`).rejects.toThrow();
    const { id: _id, ...data } = event;
    await expect(
      prisma.adminMembershipAudit.create({ data: { ...data, actorId: target } }),
    ).rejects.toThrow();
    await expect(
      prisma.adminMembershipAudit.create({
        data: { ...data, fromRole: 'ADMIN', fromStatus: null },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.adminMembershipAudit.create({
        data: { ...data, action: 'CHANGE_ROLE', fromRole: 'ADMIN', fromStatus: 'ACTIVE' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.adminMembershipAudit.create({
        data: {
          ...data,
          action: 'REVOKE',
          fromRole: 'MODERATOR',
          fromStatus: 'ACTIVE',
          toStatus: 'REVOKED',
        },
      }),
    ).rejects.toThrow();
    expect(await audit(target)).toEqual([event]);
  });
});
