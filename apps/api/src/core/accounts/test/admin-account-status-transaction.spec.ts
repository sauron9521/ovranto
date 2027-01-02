import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import type { AdminMembershipStatus, AdminStaffRole, Prisma } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import { AdminAccountStatusService } from '../services/admin-account-status.service.js';

const targetId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const backupId = '33333333-3333-4333-8333-333333333333';
const command = {
  targetId,
  action: 'SUSPEND',
  expectedStatus: 'ACTIVE',
  reasonCode: 'SECURITY',
} as const;

type MembershipRow = { role: AdminStaffRole; status: AdminMembershipStatus };

function setup(
  targetStatus: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE',
  actorMembership: MembershipRow | null = { role: 'SUPER_ADMIN', status: 'ACTIVE' },
  targetMembership: MembershipRow | null = null,
) {
  const tx = {
    $queryRaw: vi.fn(
      (sql: TemplateStringsArray, id: string, _lock?: Prisma.Sql): Promise<unknown[]> =>
        sql.join('').includes('"admin_memberships"')
          ? Promise.resolve(
              (id === actorId ? [actorMembership] : [targetMembership]).filter(Boolean),
            )
          : Promise.resolve([
              {
                id,
                role: id === actorId || id === backupId ? 'ADMIN' : 'ATHLETE',
                status: id === actorId || id === backupId ? 'ACTIVE' : targetStatus,
                deletedAt: null,
              },
            ]),
    ),
    user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    session: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    refreshTokenFamily: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    refreshToken: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    adminAccountStatusAudit: { create: vi.fn().mockResolvedValue({}) },
  };
  const client = tx as unknown as Prisma.TransactionClient;
  const database = {
    $transaction: vi.fn(
      (work: (transaction: Prisma.TransactionClient) => Promise<unknown>, _options: unknown) =>
        work(client),
    ),
  };
  const config = new ConfigService({ SUPERADMIN_USER_IDS: [actorId, backupId].join(',') });
  const service = new AdminAccountStatusService(database as unknown as PrismaService, config);
  return { tx, client, database, service };
}

describe('internal account status transaction composition', () => {
  it.each([
    ['ACTIVE', 'SUSPEND', 'SUSPENDED'],
    ['SUSPENDED', 'REACTIVATE', 'ACTIVE'],
  ] as const)('applies %s via %s in the supplied transaction', async (before, action, after) => {
    const { service, tx, client, database } = setup(before);
    expect(
      await service.transitionWithinTransaction(client, actorId, {
        ...command,
        action,
        expectedStatus: before,
      }),
    ).toEqual({ kind: 'changed', status: after });
    expect(database.$transaction).not.toHaveBeenCalled();
    const queries = tx.$queryRaw.mock.calls;
    expect(queries.map(([, id]) => id)).toEqual([targetId, actorId, actorId, targetId]);
    for (const [, , lock] of queries.slice(0, 2)) expect(lock?.sql).toBe('FOR UPDATE NOWAIT');
    for (const [sql] of queries.slice(2)) {
      expect(sql.join('')).toContain('FOR SHARE NOWAIT');
      expect(sql.join('')).not.toMatch(/"status"\s*=/);
    }
    expect(tx.user.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: targetId, deletedAt: null, status: before },
      data: { status: after, authInvalidatedAt: expect.any(Date) },
    });
    expect(tx.session.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { userId: targetId } });
    expect(tx.refreshTokenFamily.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: targetId },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: targetId },
      data: { revoked: true },
    });
    expect(tx.adminAccountStatusAudit.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        actorId,
        targetId,
        action,
        fromStatus: before,
        toStatus: after,
        reasonCode: 'SECURITY',
      },
    });
  });

  it('preserves the existing standalone transaction, wait policy and timeout', async () => {
    const { service, tx, database } = setup();
    expect(await service.transition(actorId, targetId, 'SUSPEND', 'ACTIVE', 'SECURITY')).toEqual({
      kind: 'changed',
      status: 'SUSPENDED',
    });
    expect(database.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      maxWait: 5000,
      timeout: 10000,
    });
    for (const [, , lock] of tx.$queryRaw.mock.calls.slice(0, 2))
      expect(lock?.sql).toBe('FOR UPDATE');
    expect(tx.adminAccountStatusAudit.create).toHaveBeenCalledOnce();
  });

  it('rejects an unallowlisted actor, invalid command and self-target before reading rows', async () => {
    const { service, tx, client } = setup();
    await expect(service.transitionWithinTransaction(client, targetId, command)).rejects.toThrow(
      'Insufficient administrative permissions',
    );
    await expect(
      service.transitionWithinTransaction(client, actorId, { ...command, proof: 'unexpected' }),
    ).rejects.toThrow();
    await expect(
      service.transitionWithinTransaction(client, actorId, { ...command, targetId: actorId }),
    ).rejects.toThrow('Cross-account command cannot target the operator');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('rechecks the persisted operator and protects configured backup operators', async () => {
    const { service, tx, client } = setup();
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: targetId, role: 'ATHLETE', status: 'ACTIVE', deletedAt: null }])
      .mockResolvedValueOnce([{ id: actorId, role: 'ATHLETE', status: 'ACTIVE', deletedAt: null }]);
    await expect(service.transitionWithinTransaction(client, actorId, command)).rejects.toThrow(
      'Invalid operator',
    );
    await expect(
      service.transitionWithinTransaction(client, actorId, { ...command, targetId: backupId }),
    ).rejects.toThrow('Suspending an operator or self is not allowed');
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.adminAccountStatusAudit.create).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { role: 'ADMIN', status: 'PENDING_REVIEW' },
    { role: 'SUPER_ADMIN', status: 'REVOKED' },
    { role: 'ADMIN', status: 'ACTIVE' },
    { role: 'MODERATOR', status: 'ACTIVE' },
  ] satisfies Array<MembershipRow | null>)(
    'denies actor membership %j before target membership and writes',
    async (membership) => {
      const { service, tx, client } = setup('SUSPENDED', membership);
      await expect(service.transitionWithinTransaction(client, actorId, command)).rejects.toThrow(
        'Insufficient administrative permissions',
      );
      expect(tx.$queryRaw.mock.calls.map(([, id]) => id)).toEqual([targetId, actorId, actorId]);
      expect(tx.user.updateMany).not.toHaveBeenCalled();
      expect(tx.session.deleteMany).not.toHaveBeenCalled();
      expect(tx.adminAccountStatusAudit.create).not.toHaveBeenCalled();
    },
  );

  it('denies suspension of persisted Super Admin even if already suspended', async () => {
    const { service, tx, client } = setup('SUSPENDED', undefined, {
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    await expect(service.transitionWithinTransaction(client, actorId, command)).rejects.toThrow(
      'Suspending a Super Admin is not allowed',
    );
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.adminAccountStatusAudit.create).not.toHaveBeenCalled();
  });

  it.each(['PENDING_REVIEW', 'REVOKED'] as const)(
    'does not mistake %s target membership for current authority',
    async (status) => {
      const { service, tx, client } = setup('ACTIVE', undefined, {
        role: status === 'PENDING_REVIEW' ? 'ADMIN' : 'SUPER_ADMIN',
        status,
      });
      await expect(service.transitionWithinTransaction(client, actorId, command)).resolves.toEqual({
        kind: 'changed',
        status: 'SUSPENDED',
      });
      expect(tx.adminAccountStatusAudit.create).toHaveBeenCalledOnce();
    },
  );

  it('does not treat a contested target membership as absent', async () => {
    const { service, tx, client } = setup();
    const contested = new Error('fixture membership lock contention');
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: targetId, role: 'ATHLETE', status: 'ACTIVE', deletedAt: null }])
      .mockResolvedValueOnce([{ id: actorId, role: 'ADMIN', status: 'ACTIVE', deletedAt: null }])
      .mockResolvedValueOnce([{ role: 'SUPER_ADMIN', status: 'ACTIVE' }])
      .mockRejectedValueOnce(contested);
    await expect(service.transitionWithinTransaction(client, actorId, command)).rejects.toBe(
      contested,
    );
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.adminAccountStatusAudit.create).not.toHaveBeenCalled();
  });

  it('preserves idempotent no-op without further writes', async () => {
    const { service, tx, client } = setup('SUSPENDED');
    expect(await service.transitionWithinTransaction(client, actorId, command)).toEqual({
      kind: 'unchanged',
      status: 'SUSPENDED',
    });
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.session.deleteMany).not.toHaveBeenCalled();
    expect(tx.adminAccountStatusAudit.create).not.toHaveBeenCalled();
  });

  it('propagates audit failure so the enclosing transaction must roll back', async () => {
    const { service, tx, client, database } = setup();
    const failure = new Error('fixture audit failure');
    tx.adminAccountStatusAudit.create.mockRejectedValueOnce(failure);
    await expect(service.transitionWithinTransaction(client, actorId, command)).rejects.toBe(
      failure,
    );
    expect(database.$transaction).not.toHaveBeenCalled();
  });
});
