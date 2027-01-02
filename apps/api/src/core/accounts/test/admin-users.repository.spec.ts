import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { UsersRepository } from '../repositories/users.repository.js';
import { adminUserDetailSelect, adminUserListSelect } from '../selects/user.select.js';
import type { PrismaService } from '#infra/database/index';

const operatorId = 'operator-1';

describe('UsersRepository privileged directory reads', () => {
  it('whitelists fields, excludes deleted rows, bounds result size and stabilizes page order', async () => {
    const tx = {
      $queryRaw: vi.fn((sql: TemplateStringsArray) =>
        Promise.resolve(sql.join('?').includes('"admin_memberships"') ? [] : [{ id: operatorId }]),
      ),
      user: { findMany: vi.fn(), count: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)),
    };
    tx.user.findMany.mockResolvedValue([
      {
        id: 'a',
        email: 'user@example.test',
        role: 'ATHLETE',
        createdAt: new Date('2026-11-21T10:00:00Z'),
        status: 'ACTIVE',
      },
    ]);
    tx.user.count.mockResolvedValue(51);

    const repo = new UsersRepository(prisma as unknown as PrismaService);
    const result = await repo.listForAdmin(
      {
        page: 2,
        limit: 20,
        role: 'ATHLETE',
        status: 'ACTIVE',
        search: 'user',
        createdFrom: '2026-01-01T00:00:00Z',
        createdTo: '2026-11-30T00:00:00Z',
      },
      operatorId,
    );

    const where = {
      deletedAt: null,
      role: 'ATHLETE',
      status: 'ACTIVE',
      email: { contains: 'user', mode: 'insensitive' },
      createdAt: {
        gte: new Date('2026-01-01T00:00:00Z'),
        lte: new Date('2026-11-30T00:00:00Z'),
      },
    };
    expect(tx.user.findMany).toHaveBeenCalledExactlyOnceWith({
      where,
      skip: 20,
      take: 20,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: adminUserListSelect,
    });
    expect(tx.user.count).toHaveBeenCalledExactlyOnceWith({ where });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    const sql = tx.$queryRaw.mock.calls[0]![0].join('?');
    expect(sql).toContain('FOR SHARE');
    expect(sql).toContain('"deleted_at" IS NULL');
    expect(sql).toContain('"status" = \'ACTIVE\'');
    expect(sql).toContain('"role" = \'ADMIN\'');
    expect(tx.$queryRaw.mock.calls[0]!.slice(1)).toEqual([operatorId]);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.findMany.mock.invocationCallOrder[0]!,
    );
    expect(tx.user.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.count.mock.invocationCallOrder[0]!,
    );
    expect(result).toMatchObject({
      data: [{ email: 'user@example.test', status: 'ACTIVE' }],
      meta: { total: 51, skip: 20, take: 20, totalPages: 3 },
    });
    expect(Object.keys(result.data[0]!)).toEqual(['id', 'email', 'role', 'createdAt', 'status']);
    expect(adminUserListSelect).not.toHaveProperty('passwordHash');
    expect(adminUserListSelect).not.toHaveProperty('deletedAt');
    expect(adminUserListSelect).not.toHaveProperty('profile');
  });
  it('denies stale operator before list, count or detail disclosure', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)),
    };
    const repo = new UsersRepository(prisma as unknown as PrismaService);
    await expect(repo.listForAdmin({ page: 1, limit: 20 }, operatorId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(repo.findForAdminDetails('target', operatorId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.user.findMany).not.toHaveBeenCalled();
    expect(tx.user.count).not.toHaveBeenCalled();
    expect(tx.user.findUnique).not.toHaveBeenCalled();
  });

  it('selects minimal detail fields and hides missing/soft-deleted accounts', async () => {
    const account = {
      id: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
      email: 'person@example.test',
      role: 'TRAINER',
      emailVerified: true,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-11-21T00:00:00Z'),
      status: 'SUSPENDED',
    };
    const tx = {
      $queryRaw: vi.fn((sql: TemplateStringsArray) =>
        Promise.resolve(sql.join('?').includes('"admin_memberships"') ? [] : [{ id: operatorId }]),
      ),
      user: { findUnique: vi.fn().mockResolvedValue(account) },
    };
    const prisma = {
      $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)),
    };
    const repo = new UsersRepository(prisma as unknown as PrismaService);
    const found = await repo.findForAdminDetails(account.id, operatorId);
    expect(tx.user.findUnique).toHaveBeenCalledExactlyOnceWith({
      where: { id: account.id, deletedAt: null },
      select: adminUserDetailSelect,
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.findUnique.mock.invocationCallOrder[0]!,
    );
    expect(found).toEqual(account);
    expect(Object.keys(found!).sort()).toEqual([
      'createdAt',
      'email',
      'emailVerified',
      'id',
      'role',
      'status',
      'updatedAt',
    ]);
    for (const forbidden of [
      'profile',
      'passwordHash',
      'deletedAt',
      'sessions',
      'preferredLocale',
    ]) {
      expect(adminUserDetailSelect).not.toHaveProperty(forbidden);
    }
    tx.user.findUnique.mockResolvedValueOnce(null);
    await expect(repo.findForAdminDetails(account.id, operatorId)).resolves.toBeNull();
  });
});

describe('UsersRepository bounded registration metrics', () => {
  const end = new Date('2026-12-10T12:30:00.000Z');
  const start = new Date('2026-11-10T12:30:00.000Z');

  function setup() {
    const tx = {
      $queryRaw: vi.fn((sql: TemplateStringsArray) =>
        Promise.resolve(sql.join('?').includes('"admin_memberships"') ? [] : [{ id: operatorId }]),
      ),
      user: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>, _options: unknown) =>
        run(tx),
      ),
    };
    return { tx, prisma, repo: new UsersRepository(prisma as unknown as PrismaService) };
  }

  it('aggregates only non-deleted accounts inside the fixed half-open interval', async () => {
    const { tx, prisma, repo } = setup();
    tx.user.groupBy.mockResolvedValue([
      { status: 'SUSPENDED', _count: { _all: 2 } },
      { status: 'ACTIVE', _count: { _all: 5 } },
    ]);
    await expect(repo.readRegistrationMetricsForAdmin(operatorId, end)).resolves.toEqual({
      window: { from: start.toISOString(), toExclusive: end.toISOString() },
      registrations: 7,
      activeRegistrations: 5,
      suspendedRegistrations: 2,
    });
    expect(tx.user.groupBy).toHaveBeenCalledExactlyOnceWith({
      by: ['status'],
      where: { deletedAt: null, createdAt: { gte: start, lt: end } },
      _count: { _all: true },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.groupBy.mock.invocationCallOrder[0]!,
    );
    expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      maxWait: 5000,
      timeout: 5000,
    });
  });

  it('returns real zero counts for an empty result and defaults a missing group to zero', async () => {
    const { tx, repo } = setup();
    expect(await repo.readRegistrationMetricsForAdmin(operatorId, end)).toMatchObject({
      registrations: 0,
      activeRegistrations: 0,
      suspendedRegistrations: 0,
    });
    tx.user.groupBy.mockResolvedValueOnce([{ status: 'ACTIVE', _count: { _all: 3 } }]);
    expect(await repo.readRegistrationMetricsForAdmin(operatorId, end)).toMatchObject({
      registrations: 3,
      activeRegistrations: 3,
      suspendedRegistrations: 0,
    });
  });

  it('does not query metrics for a stale operator or turn database errors into zeros', async () => {
    const { tx, repo } = setup();
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(repo.readRegistrationMetricsForAdmin(operatorId, end)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.user.groupBy).not.toHaveBeenCalled();
    tx.user.groupBy.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(repo.readRegistrationMetricsForAdmin(operatorId, end)).rejects.toThrow(
      'database unavailable',
    );
  });

  it('rejects invalid reference time before opening a transaction', async () => {
    const { repo, prisma } = setup();
    await expect(repo.readRegistrationMetricsForAdmin(operatorId, new Date(NaN))).rejects.toThrow(
      'Invalid registration metrics time',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
