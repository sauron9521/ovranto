import { describe, expect, it, vi } from 'vitest';
import { ADMIN_PERMISSIONS, hasPersistedAdminPermission } from './admin-permissions.js';
import {
  legacyMembershipPermits,
  legacyMembershipPermissionFilter,
  legacyMembershipPermitsLockedOwner,
} from './legacy-admin-membership.policy.js';

describe('negative-only legacy Admin membership compatibility', () => {
  it.each(ADMIN_PERMISSIONS)(
    'intersects ACTIVE membership for %s without granting by itself',
    (permission) => {
      expect(legacyMembershipPermits(null, permission)).toBe(true);
      expect(legacyMembershipPermits({ status: 'PENDING_REVIEW', role: 'ADMIN' }, permission)).toBe(
        true,
      );
      for (const role of ['SUPER_ADMIN', 'ADMIN', 'MODERATOR'] as const) {
        expect(legacyMembershipPermits({ status: 'ACTIVE', role }, permission)).toBe(
          hasPersistedAdminPermission(role, permission),
        );
        expect(legacyMembershipPermits({ status: 'REVOKED', role }, permission)).toBe(false);
      }
    },
  );
  it('uses only explicit console roles in the exact relation filter', () => {
    expect(legacyMembershipPermissionFilter('admin.console.read')).toEqual({
      OR: [
        { adminMembership: { is: null } },
        { adminMembership: { is: { status: 'PENDING_REVIEW' } } },
        { adminMembership: { is: { status: 'ACTIVE', role: { in: ['SUPER_ADMIN', 'ADMIN'] } } } },
      ],
    });
  });
  it('reads and locks the exact membership without filtering out revoked rows', async () => {
    const query = vi.fn().mockResolvedValue([{ status: 'REVOKED', role: 'SUPER_ADMIN' }]);
    await expect(
      legacyMembershipPermitsLockedOwner({ $queryRaw: query }, 'actor', 'admin.accounts.read'),
    ).resolves.toBe(false);
    expect(query.mock.calls[0]?.[0].join('?')).toContain('FOR SHARE');
    expect(query.mock.calls[0]?.[0].join('?')).not.toContain('AND');
    expect(query.mock.calls[0]?.[1]).toBe('actor');
    query.mockResolvedValueOnce([]);
    await expect(
      legacyMembershipPermitsLockedOwner({ $queryRaw: query }, 'actor', 'admin.accounts.read'),
    ).resolves.toBe(true);
    query.mockRejectedValueOnce(new Error('unavailable'));
    await expect(
      legacyMembershipPermitsLockedOwner({ $queryRaw: query }, 'actor', 'admin.accounts.read'),
    ).rejects.toThrow('unavailable');
  });
});
