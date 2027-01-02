import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';

import type { AccountStatus, AdminMembershipStatus, AdminStaffRole, Role } from '#prisma/client';
import { hasAdminPermission, hasPersistedAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

import type { AdminMembershipTransaction } from '../types/admin-membership-reader.contract.js';

const staffRole = z.enum(['SUPER_ADMIN', 'ADMIN', 'MODERATOR']);
const fields = {
  targetId: z.uuid().transform((id) => id.toLowerCase()),
  expectedRole: staffRole,
  expectedEpoch: z.uuid().transform((epoch) => epoch.toLowerCase()),
};

export const adminMembershipTransitionIntentSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...fields, action: z.literal('REVOKE') }),
  z.strictObject({ ...fields, action: z.literal('CHANGE_ROLE'), newRole: staffRole }),
]);

type UserRow = { id: string; role: Role; status: AccountStatus; deletedAt: Date | null };
type MembershipRow = {
  role: AdminStaffRole;
  status: AdminMembershipStatus;
  sessionEpoch: string;
};

/**
 * Internal R4f precondition only, deliberately NOT a writer or public API.
 * The exact actor and target must be bound to fresh Admin session/step-up
 * proof by the caller in this same interactive transaction. A returned intent
 * is not portable authority; never retain it after the transaction ends.
 * Future writers must include epoch-conditional mutation, session revocation
 * and durable audit in that transaction. Do not catch lock failures inside it.
 */
export async function guardAdminMembershipTransition(
  tx: AdminMembershipTransaction,
  actorId: string,
  input: unknown,
  configuredOperatorIds: unknown,
): Promise<z.infer<typeof adminMembershipTransitionIntentSchema>> {
  const operators = parseOperatorSuperAdminIds(configuredOperatorIds);
  if (!hasAdminPermission('ADMIN', 'admin.roles.assign', actorId, operators)) {
    throw new ForbiddenException('Insufficient administrative permissions');
  }
  const actor = actorId.toLowerCase();
  const intent = adminMembershipTransitionIntentSchema.parse(input);
  if (actor === intent.targetId) {
    throw new ForbiddenException('Cross-account command cannot target the operator');
  }

  // Same User-first, sorted order as status mutation and cross-account MFA.
  // NOWAIT also fails closed when called after the step-up locks.
  const accounts = new Map<string, UserRow>();
  for (const id of [actor, intent.targetId].sort()) {
    const rows = await tx.$queryRaw<UserRow[]>`
      SELECT "id", "role", "status", "deleted_at" AS "deletedAt"
      FROM "users" WHERE "id" = ${id} FOR UPDATE NOWAIT
    `;
    if (rows.length === 1) accounts.set(id, rows[0]!);
  }

  const operator = accounts.get(actor);
  if (
    !operator ||
    operator.deletedAt ||
    operator.status !== 'ACTIVE' ||
    operator.role !== 'ADMIN'
  ) {
    throw new ForbiddenException('Insufficient administrative permissions');
  }

  const actorMembership = await tx.$queryRaw<MembershipRow[]>`
    SELECT "role", "status", "session_epoch" AS "sessionEpoch"
    FROM "admin_memberships" WHERE "user_id" = ${actor} FOR SHARE NOWAIT
  `;
  if (
    actorMembership.length !== 1 ||
    actorMembership[0]?.status !== 'ACTIVE' ||
    !hasPersistedAdminPermission(actorMembership[0].role, 'admin.roles.assign')
  ) {
    throw new ForbiddenException('Insufficient administrative permissions');
  }

  // Only an authorized actor may learn whether the target exists.
  const target = accounts.get(intent.targetId);
  if (!target || target.deletedAt) throw new NotFoundException('Account not found');
  // Revocation may remove privilege from a suspended account; role changes
  // cannot elevate or alter the role of an ineligible target.
  if (intent.action === 'CHANGE_ROLE' && target.status !== 'ACTIVE') {
    throw new ConflictException('Account is not active');
  }
  const targetMembership = await tx.$queryRaw<MembershipRow[]>`
    SELECT "role", "status", "session_epoch" AS "sessionEpoch"
    FROM "admin_memberships" WHERE "user_id" = ${intent.targetId} FOR UPDATE NOWAIT
  `;
  const membership = targetMembership[0];
  if (
    targetMembership.length !== 1 ||
    !membership ||
    membership.status !== 'ACTIVE' ||
    membership.role !== intent.expectedRole ||
    membership.sessionEpoch !== intent.expectedEpoch
  ) {
    throw new ConflictException('Membership changed; refresh before retrying');
  }
  if (intent.action === 'CHANGE_ROLE' && intent.newRole === membership.role) {
    throw new ConflictException('Membership role is unchanged');
  }

  // No count-then-write race: the distinct, eligible persisted SUPER_ADMIN
  // actor remains locked and active until the caller commits. Opposing role
  // changes cannot both pass. This does not police arbitrary DB writers.
  return intent;
}
