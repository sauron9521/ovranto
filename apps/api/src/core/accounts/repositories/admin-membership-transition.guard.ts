import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';

import type {
  AccountStatus,
  AdminMembershipOrigin,
  AdminMembershipStatus,
  AdminStaffRole,
  Role,
} from '#prisma/client';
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

const grantIntentSchema = z.strictObject({
  targetId: fields.targetId,
  action: z.literal('GRANT'),
  newRole: staffRole,
  expected: z.union([
    z.null(),
    z.strictObject({
      status: z.enum(['PENDING_REVIEW', 'REVOKED']),
      role: staffRole,
      epoch: fields.expectedEpoch,
    }),
  ]),
});

export const adminMembershipMutationIntentSchema = z.union([
  adminMembershipTransitionIntentSchema,
  grantIntentSchema,
]);

type ExistingIntent = z.infer<typeof adminMembershipTransitionIntentSchema>;
type MutationIntent = z.infer<typeof adminMembershipMutationIntentSchema>;

type UserRow = { id: string; role: Role; status: AccountStatus; deletedAt: Date | null };
type MembershipRow = {
  role: AdminStaffRole;
  status: AdminMembershipStatus;
  sessionEpoch: string;
  origin: AdminMembershipOrigin;
};

function requireOperator(actorId: string, configuredOperatorIds: unknown): void {
  const operators = parseOperatorSuperAdminIds(configuredOperatorIds);
  if (!hasAdminPermission('ADMIN', 'admin.roles.assign', actorId, operators)) {
    throw new ForbiddenException('Insufficient administrative permissions');
  }
}

/** Locks both participants and membership rows. No mutation or proof verification here. */
async function lockParticipants(
  tx: AdminMembershipTransaction,
  actorId: string,
  targetId: string,
): Promise<{ target: UserRow; membership: MembershipRow | null }> {
  const actor = actorId.toLowerCase();
  if (actor === targetId) {
    throw new ForbiddenException('Cross-account command cannot target the operator');
  }

  // Same User-first, sorted order as status mutation and cross-account MFA.
  // NOWAIT also fails closed when called after the step-up locks.
  const accounts = new Map<string, UserRow>();
  for (const id of [actor, targetId].sort()) {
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
    SELECT "role", "status", "session_epoch" AS "sessionEpoch", "origin"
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
  const target = accounts.get(targetId);
  if (!target || target.deletedAt) throw new NotFoundException('Account not found');
  const targetMembership = await tx.$queryRaw<MembershipRow[]>`
    SELECT "role", "status", "session_epoch" AS "sessionEpoch", "origin"
    FROM "admin_memberships" WHERE "user_id" = ${targetId} FOR UPDATE NOWAIT
  `;
  if (targetMembership.length > 1) throw new ConflictException('Membership changed');
  return { target, membership: targetMembership[0] ?? null };
}

function validateExistingTransition(
  intent: ExistingIntent,
  target: UserRow,
  membership: MembershipRow | null,
): void {
  if (intent.action === 'CHANGE_ROLE' && target.status !== 'ACTIVE') {
    throw new ConflictException('Account is not active');
  }
  if (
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
}

/** BR45 read-only precondition; retain its original strict intent contract. */
export async function guardAdminMembershipTransition(
  tx: AdminMembershipTransaction,
  actorId: string,
  input: unknown,
  configuredOperatorIds: unknown,
): Promise<ExistingIntent> {
  requireOperator(actorId, configuredOperatorIds);
  const intent = adminMembershipTransitionIntentSchema.parse(input);
  const { target, membership } = await lockParticipants(tx, actorId, intent.targetId);
  validateExistingTransition(intent, target, membership);
  return intent;
}

/**
 * Internal writer precondition: caller must bind the same actor/target/session
 * to fresh step-up and perform conditional write, revocation and audit in this
 * transaction. No runtime authority cutover. Bootstrap lifecycle stays excluded.
 */
export async function guardAdminMembershipMutation(
  tx: AdminMembershipTransaction,
  actorId: string,
  input: unknown,
  configuredOperatorIds: unknown,
): Promise<{ intent: MutationIntent; before: MembershipRow | null }> {
  requireOperator(actorId, configuredOperatorIds);
  const intent = adminMembershipMutationIntentSchema.parse(input);
  const { target, membership } = await lockParticipants(tx, actorId, intent.targetId);
  if (membership?.origin === 'OPERATOR_BOOTSTRAP') {
    throw new ConflictException('Bootstrap membership requires separate lifecycle review');
  }
  if (intent.action === 'GRANT') {
    if (target.status !== 'ACTIVE') throw new ConflictException('Account is not active');
    const expected = intent.expected;
    if (
      expected === null
        ? membership !== null
        : membership === null ||
          membership.status !== expected.status ||
          membership.role !== expected.role ||
          membership.sessionEpoch !== expected.epoch
    ) {
      throw new ConflictException('Membership changed; refresh before retrying');
    }
  } else {
    validateExistingTransition(intent, target, membership);
  }
  return { intent, before: membership };
}
