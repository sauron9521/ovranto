import type { AdminMembershipStatus, AdminStaffRole, Prisma } from '#prisma/client';
import {
  ADMIN_PERMISSIONS,
  hasPersistedAdminPermission,
  type AdminPermission,
} from './admin-permissions.js';

type Membership = { status: AdminMembershipStatus; role: AdminStaffRole };
const staffRoles = [
  'SUPER_ADMIN',
  'ADMIN',
  'MODERATOR',
] as const satisfies readonly AdminStaffRole[];

/**
 * Negative-only compatibility fence. The caller must independently establish
 * legacy permission and current account eligibility. Missing/pending membership
 * preserves that legacy decision; ACTIVE can only restrict it, REVOKED denies.
 */
export function legacyMembershipPermits(
  membership: Membership | null,
  permission: AdminPermission,
): boolean {
  if (!ADMIN_PERMISSIONS.includes(permission)) return false;
  if (membership === null || membership.status === 'PENDING_REVIEW') return true;
  return membership.status === 'ACTIVE' && hasPersistedAdminPermission(membership.role, permission);
}

/** Same policy in the Admin-session relation predicate. No ordinary credentials. */
export function legacyMembershipPermissionFilter(
  permission: AdminPermission,
): Pick<Prisma.UserWhereInput, 'OR'> {
  if (!ADMIN_PERMISSIONS.includes(permission)) return { OR: [] };
  return {
    OR: [
      { adminMembership: { is: null } },
      { adminMembership: { is: { status: 'PENDING_REVIEW' } } },
      {
        adminMembership: {
          is: {
            status: 'ACTIVE',
            role: {
              in: staffRoles.filter((role) => hasPersistedAdminPermission(role, permission)),
            },
          },
        },
      },
    ],
  };
}

/**
 * The caller MUST already hold the eligible legacy User row lock in this same
 * transaction (User first, membership second). Do not filter ACTIVE in SQL:
 * otherwise REVOKED/contested rows could be mistaken for absent inventory.
 */
export async function legacyMembershipPermitsLockedOwner(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'> & {
    readonly $connect?: never;
    readonly $disconnect?: never;
  },
  userId: string,
  permission: AdminPermission,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Membership[]>`
    SELECT "status", "role" FROM "admin_memberships"
    WHERE "user_id" = ${userId}
    FOR SHARE
  `;
  return rows.length <= 1 && legacyMembershipPermits(rows[0] ?? null, permission);
}
