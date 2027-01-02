import type { Prisma } from '#prisma/client';

/**
 * Compatibility-stage negative fence, NOT persisted permission authority.
 * Preserve absent/pending/active membership behavior; explicit revocation
 * must never fall back to a legacy Admin cookie or credential issuance.
 * Apply only to the Admin realm, never ordinary session/token eligibility.
 */
export const LEGACY_ADMIN_MEMBERSHIP_NOT_REVOKED = {
  OR: [
    { adminMembership: { is: null } },
    { adminMembership: { is: { status: { in: ['PENDING_REVIEW', 'ACTIVE'] } } } },
  ],
} satisfies Prisma.UserWhereInput;
