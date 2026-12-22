import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

export function reviewOperatorIds(config: unknown): string[] {
  const ids = parseOperatorSuperAdminIds(config);
  return [...ids]
    .filter((id) => hasAdminPermission('ADMIN', 'admin.accounts.manage', id, ids))
    .sort();
}

// Shared by HTTP policy and the transaction-time inbox fence.
export function isAdminReviewOperator(config: unknown, recipientId: string): boolean {
  return reviewOperatorIds(config).includes(recipientId);
}
