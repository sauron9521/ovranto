import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '#infra/database/index';
import type { AppConfigService } from '#common/config/app-config.types';
import { ADMIN_PERMISSIONS, type AdminPermission } from '#common/rbac/admin-permissions';
import { compareAdminPermissionModels } from '../policies/admin-membership-shadow.policy.js';
import { AdminMembershipRepository } from '../repositories/admin-membership.repository.js';
import { AdminMembershipReaderService } from '../services/admin-membership-reader.service.js';

const userId = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
describe('persisted membership reader and diagnostic shadow', () => {
  it('never falls back to a configured operator when persisted membership is missing', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ legacyRole: 'ADMIN', staffRole: null }]),
    };
    const service = new AdminMembershipReaderService(
      new AdminMembershipRepository(prisma as unknown as PrismaService),
      { get: () => userId } as unknown as AppConfigService,
    );
    expect(await service.readCurrentStaffRole(userId)).toBeNull();
    expect(await service.compareLegacyPermissions(userId)).toEqual({
      legacyOnly: [...ADMIN_PERMISSIONS],
      membershipOnly: [],
    });
    const sql = prisma.$queryRaw.mock.calls[0]![0].join('?');
    expect(sql).toContain('LEFT JOIN "admin_memberships"');
    expect(sql).toContain('m."status" = \'ACTIVE\'');
    expect(sql).toContain('u."status" = \'ACTIVE\'');
    expect(sql).toContain('u."deleted_at" IS NULL');
  });
  it('detects mismatches without changing the legacy decision or granting a union', () => {
    expect(
      compareAdminPermissionModels(
        { legacyRole: 'ADMIN', staffRole: 'SUPER_ADMIN' },
        userId,
        new Set([userId]),
      ),
    ).toEqual({ legacyOnly: [], membershipOnly: [] });
    expect(
      compareAdminPermissionModels({ legacyRole: 'ADMIN', staffRole: 'ADMIN' }, userId, new Set()),
    ).toEqual({ legacyOnly: [], membershipOnly: [] });
    expect(
      compareAdminPermissionModels(
        { legacyRole: 'ATHLETE', staffRole: 'ADMIN' },
        userId,
        new Set(),
      ),
    ).toEqual({ legacyOnly: [], membershipOnly: ['admin.console.read'] });
    expect(
      compareAdminPermissionModels(
        { legacyRole: 'ADMIN', staffRole: 'MODERATOR' },
        userId,
        new Set(),
      ),
    ).toEqual({ legacyOnly: ['admin.console.read'], membershipOnly: [] });
    expect(compareAdminPermissionModels(null, userId, new Set([userId]))).toEqual({
      legacyOnly: [],
      membershipOnly: [],
    });
  });
  it('reads only current active membership under user-first transaction locks', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([{ role: 'ATHLETE' }])
      .mockResolvedValueOnce([{ role: 'MODERATOR' }]);
    const repo = new AdminMembershipRepository({} as PrismaService);
    expect(await repo.findCurrentRoleForWrite({ $queryRaw: query }, userId)).toBe('MODERATOR');
    expect(query.mock.calls[0]![0].join('?')).toContain('FROM "users"');
    expect(query.mock.calls[1]![0].join('?')).toContain('FROM "admin_memberships"');
    for (const call of query.mock.calls) {
      expect(call[0].join('?')).toContain('FOR SHARE');
      expect(call[0].join('?')).toContain('"status" = \'ACTIVE\'');
      expect(call[1]).toBe(userId);
    }
  });
  it('fails closed on absent or skipped user or membership without another query or legacy fallback', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ role: 'ADMIN' }])
      .mockResolvedValueOnce([]);
    const repo = new AdminMembershipRepository({} as PrismaService);
    const tx = { $queryRaw: query };
    expect(await repo.findCurrentRoleForWrite(tx, userId, 'skip-locked')).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(await repo.findCurrentRoleForWrite(tx, userId, 'skip-locked')).toBeNull();
    expect(query).toHaveBeenCalledTimes(3);
    for (const call of query.mock.calls)
      expect(call[2]).toMatchObject({ strings: ['SKIP LOCKED'] });
  });
  it('checks every requested persisted permission, independently of legacy authority', async () => {
    const query = vi.fn().mockResolvedValue([{ legacyRole: 'ADMIN', staffRole: 'ADMIN' }]);
    const service = new AdminMembershipReaderService(
      new AdminMembershipRepository({ $queryRaw: query } as unknown as PrismaService),
      { get: () => userId } as unknown as AppConfigService,
    );
    expect(await service.hasCurrentPermissions(userId, ['admin.console.read'])).toBe(true);
    expect(
      await service.hasCurrentPermissions(userId, ['admin.console.read', 'admin.accounts.manage']),
    ).toBe(false);
    query.mockResolvedValueOnce([{ legacyRole: 'ADMIN', staffRole: null }]);
    expect(await service.hasCurrentPermissions(userId, ['admin.console.read'])).toBe(false);
    query.mockResolvedValueOnce([{ legacyRole: 'ATHLETE', staffRole: 'SUPER_ADMIN' }]);
    expect(await service.hasCurrentPermissions(userId, ADMIN_PERMISSIONS)).toBe(true);
  });
  it('rejects malformed and empty requirements before IO and copies requirements across await', async () => {
    const sparse: unknown[] = [];
    sparse.length = 1;
    const query = vi.fn().mockResolvedValue([{ legacyRole: 'ATHLETE', staffRole: 'ADMIN' }]);
    const service = new AdminMembershipReaderService(
      new AdminMembershipRepository({ $queryRaw: query } as unknown as PrismaService),
      {} as AppConfigService,
    );
    const txQuery = vi
      .fn()
      .mockResolvedValueOnce([{ role: 'ATHLETE' }])
      .mockResolvedValueOnce([{ role: 'ADMIN' }]);
    const tx = { $queryRaw: txQuery };
    for (const invalid of [
      [],
      ['admin.unknown'],
      sparse,
      null,
      'admin.console.read',
    ] as unknown as readonly AdminPermission[][]) {
      expect(await service.hasCurrentPermissions(userId, invalid)).toBe(false);
      expect(await service.hasCurrentPermissionsForWrite(tx, userId, invalid)).toBe(false);
    }
    expect(query).not.toHaveBeenCalled();
    expect(txQuery).not.toHaveBeenCalled();
    const required: AdminPermission[] = ['admin.console.read', 'admin.accounts.manage'];
    const result = service.hasCurrentPermissions(userId, required);
    required.pop();
    expect(await result).toBe(false);
    expect(await service.hasCurrentPermissionsForWrite(tx, userId, ['admin.console.read'])).toBe(
      true,
    );
    expect(txQuery).toHaveBeenCalledTimes(2);
  });
  it('denies locked reads if the persisted membership is absent or contested and propagates storage errors', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([{ role: 'ADMIN' }])
      .mockResolvedValueOnce([]);
    const failure = new Error('storage unavailable');
    const service = new AdminMembershipReaderService(
      new AdminMembershipRepository({
        $queryRaw: vi.fn().mockRejectedValue(failure),
      } as unknown as PrismaService),
      { get: () => userId } as unknown as AppConfigService,
    );
    expect(
      await service.hasCurrentPermissionsForWrite(
        { $queryRaw: query },
        userId,
        ['admin.console.read'],
        'skip-locked',
      ),
    ).toBe(false);
    expect(await service.hasCurrentPermissions(userId, []).catch(() => true)).toBe(false);
    await expect(service.hasCurrentPermissions(userId, ['admin.console.read'])).rejects.toBe(
      failure,
    );
    await expect(
      service.hasCurrentPermissionsForWrite(
        { $queryRaw: vi.fn().mockRejectedValue(failure) },
        userId,
        ['admin.console.read'],
      ),
    ).rejects.toBe(failure);
  });
  it('does not mask database errors as successful reads', async () => {
    const failure = new Error('database unavailable');
    const repo = new AdminMembershipRepository({
      $queryRaw: vi.fn().mockRejectedValue(failure),
    } as unknown as PrismaService);
    await expect(repo.findCurrentSnapshot(userId)).rejects.toBe(failure);
    await expect(
      repo.findCurrentRoleForWrite({ $queryRaw: vi.fn().mockRejectedValue(failure) }, userId),
    ).rejects.toBe(failure);
  });
});
