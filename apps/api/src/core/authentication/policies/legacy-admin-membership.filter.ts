import { legacyMembershipPermissionFilter } from '#common/rbac/legacy-admin-membership.policy';

/** Negative-only compatibility admission for the existing Admin console realm. */
export const LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER =
  legacyMembershipPermissionFilter('admin.console.read');
