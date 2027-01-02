import { ConflictException, ForbiddenException } from '@nestjs/common';

import type { AdminStaffRole, Role } from '#prisma/client';
import { hasAdminPermission, hasPersistedAdminPermission } from '#common/rbac/admin-permissions';

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

const ACCOUNT_STATUS_ACTIONS = ['SUSPEND', 'REACTIVATE'] as const;
export type AccountStatusAction = (typeof ACCOUNT_STATUS_ACTIONS)[number];

type LockedStaffIdentity = Readonly<{ id: string; role: Role; staffRole: AdminStaffRole | null }>;

export type AccountStatusTransition = Readonly<{
  actor: LockedStaffIdentity;
  target: LockedStaffIdentity & { status: AccountStatus };
  action: AccountStatusAction;
  expectedStatus: AccountStatus;
  operatorIds: ReadonlySet<string>;
}>;

export type AccountStatusDecision =
  | { kind: 'unchanged'; status: AccountStatus }
  | { kind: 'change'; from: AccountStatus; to: AccountStatus };

/** Compatibility-stage intersection: neither source alone grants a status mutation. */
export function assertLockedAccountStatusOperator(
  actor: LockedStaffIdentity,
  operatorIds: ReadonlySet<string>,
): void {
  if (
    !hasAdminPermission(actor.role, 'admin.accounts.manage', actor.id, operatorIds) ||
    !hasPersistedAdminPermission(actor.staffRole, 'admin.accounts.manage')
  ) {
    throw new ForbiddenException('Insufficient administrative permissions');
  }
}

/**
 * Policy for a future transactionally locked account-status command.
 *
 * This function does NOT read or write the database, issue/revoke sessions,
 * or authorize an HTTP request by itself. Call it ONLY with the actor and
 * target's freshly re-read, locked persisted state, inside the same transaction
 * that will atomically update the account and revoke credentials.
 */
export function decideLockedAccountStatusTransition(
  input: AccountStatusTransition,
): AccountStatusDecision {
  const { actor, target, action, expectedStatus, operatorIds } = input;

  // All mutation attempts, including no-op retries, must be authorized first.
  assertLockedAccountStatusOperator(actor, operatorIds);

  if (!ACCOUNT_STATUSES.includes(target.status) || !ACCOUNT_STATUSES.includes(expectedStatus)) {
    throw new ConflictException('Unsupported account status');
  }
  if (!ACCOUNT_STATUS_ACTIONS.includes(action)) {
    throw new ConflictException('Unsupported account status action');
  }

  if (action === 'SUSPEND') {
    // Protect every configured operator and every active persisted SUPER_ADMIN,
    // even outside the legacy allowlist. Do not count eligible admins: a
    // count alone would permit concurrent status changes to different users.
    if (
      actor.id.toLowerCase() === target.id.toLowerCase() ||
      operatorIds.has(target.id.toLowerCase())
    ) {
      throw new ForbiddenException('Suspending an operator or self is not allowed');
    }
    if (target.staffRole === 'SUPER_ADMIN') {
      throw new ForbiddenException('Suspending a Super Admin is not allowed');
    }
  }

  const desiredStatus: AccountStatus = action === 'SUSPEND' ? 'SUSPENDED' : 'ACTIVE';

  // Repeated command after success must be harmless, including when the caller
  // retries with the original expectedStatus. A different requested transition
  // against stale state must instead fail with a conflict.
  if (target.status === desiredStatus) {
    return { kind: 'unchanged', status: desiredStatus };
  }
  if (target.status !== expectedStatus) {
    throw new ConflictException('Account status changed; refresh before retrying');
  }

  return { kind: 'change', from: target.status, to: desiredStatus };
}
