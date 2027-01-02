import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import type { AdminMembershipStatus, AdminStaffRole, Prisma } from '#prisma/client';
import { ADMIN_SESSION_PURPOSE } from '#common/auth/admin-session-purpose.guard';
import type { AdminMembershipTransaction } from '../types/admin-membership-reader.contract.js';
import {
  adminMembershipMutationIntentSchema,
  guardAdminMembershipMutation,
} from './admin-membership-transition.guard.js';

export const adminMembershipMutationCommandSchema = z.strictObject({
  intent: adminMembershipMutationIntentSchema,
  reasonCode: z.enum(['SECURITY', 'POLICY', 'USER_REQUEST', 'ERROR_CORRECTION']),
});

type MutationTransaction = AdminMembershipTransaction &
  Pick<Prisma.TransactionClient, 'adminMembership' | 'adminMembershipAudit' | 'session'>;

/**
 * Dormant internal primitive; do not expose until persisted Admin authority
 * cutover, browser-step-up composition and the remaining R4f gates pass.
 * Caller supplies the same interactive transaction and canonical target from
 * trusted cross-account step-up, not a caller-provided actor/config/proof.
 * Errors MUST escape the transaction; no successful result before commit.
 */
export async function mutateAdminMembershipWithinTransaction(
  tx: MutationTransaction,
  actorId: string,
  stepUpTargetId: string,
  input: unknown,
  configuredOperatorIds: unknown,
): Promise<Readonly<{ role: AdminStaffRole; status: AdminMembershipStatus; auditId: string }>> {
  const command = adminMembershipMutationCommandSchema.parse(input);
  if (command.intent.targetId !== stepUpTargetId.toLowerCase()) {
    throw new ForbiddenException('Administrative target mismatch');
  }
  const { intent, before } = await guardAdminMembershipMutation(
    tx,
    actorId,
    command.intent,
    configuredOperatorIds,
  );
  const actor = actorId.toLowerCase();
  const targetId = intent.targetId;
  const now = new Date();
  const role = intent.action === 'REVOKE' ? intent.expectedRole : intent.newRole;
  const status = intent.action === 'REVOKE' ? 'REVOKED' : 'ACTIVE';
  if (intent.action === 'GRANT' && before === null) {
    await tx.adminMembership.create({
      data: {
        userId: targetId,
        role,
        status,
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: now,
        grantedById: actor,
      },
    });
  } else {
    if (!before) throw new ConflictException('Membership changed; refresh before retrying');
    const result = await tx.adminMembership.updateMany({
      where: {
        userId: targetId,
        role: before.role,
        status: before.status,
        sessionEpoch: before.sessionEpoch,
        origin: before.origin,
      },
      data:
        intent.action === 'REVOKE'
          ? { status, revokedAt: now, revokedById: actor }
          : {
              role,
              status,
              origin: 'EXPLICIT_ASSIGNMENT',
              grantedAt: now,
              grantedById: actor,
              revokedAt: null,
              revokedById: null,
            },
    });
    if (result.count !== 1)
      throw new ConflictException('Membership changed; refresh before retrying');
  }

  // Revoke both legacy and persisted Admin-purpose sessions, including
  // pending MFA; do not touch ordinary browser/mobile sessions or tokens.
  // The User lock fences existing User-first issuance; epoch rotates on write.
  await tx.session.deleteMany({
    where: { userId: targetId, metadata: { path: ['purpose'], equals: ADMIN_SESSION_PURPOSE } },
  });
  const audit = await tx.adminMembershipAudit.create({
    data: {
      actorId: actor,
      targetId,
      action: intent.action,
      fromRole: before?.role ?? null,
      fromStatus: before?.status ?? null,
      toRole: role,
      toStatus: status,
      reasonCode: command.reasonCode,
    },
    select: { id: true },
  });
  return { role, status, auditId: audit.id };
}
