import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { Prisma, type AccountStatus, type Role } from '#prisma/client';
import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';
import { PrismaService } from '#infra/database/index';

import { adminAccountStatusCommandSchema } from '../dto/admin-account-status.dto.js';
import {
  decideLockedAccountStatusTransition,
  type AccountStatusAction,
} from '../policies/admin-account-status.policy.js';
import {
  adminAccountStatusReasonSchema,
  type AdminAccountStatusReasonCode,
} from '../policies/admin-account-audit-reason.policy.js';

type LockedUserRow = {
  id: string;
  role: Role;
  status: AccountStatus;
  deletedAt: Date | null;
};
export type AdminAccountStatusResult = Readonly<{
  kind: 'changed' | 'unchanged';
  status: AccountStatus;
}>;

/**
 * Internal atomic primitive only. Not exposed via an HTTP controller.
 * Exposing privileged mutations requires transactionally durable audit.
 */
@Injectable()
export class AdminAccountStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async transition(
    actorId: string,
    targetId: string,
    action: AccountStatusAction,
    expectedStatus: AccountStatus,
    reason: AdminAccountStatusReasonCode,
  ): Promise<AdminAccountStatusResult> {
    const operators = this.requireLegacyOperator(actorId);
    const reasonCode = adminAccountStatusReasonSchema.parse(reason);

    try {
      return await this.prisma.$transaction(
        (tx) =>
          this.executeLocked(
            tx,
            actorId,
            targetId,
            action,
            expectedStatus,
            reasonCode,
            operators,
            false,
          ),
        { maxWait: 5_000, timeout: 10_000 },
      );
    } catch (error: unknown) {
      if (hasPrismaErrorCode(error, 'P2034'))
        throw new ConflictException('Concurrent account status transition');
      throw error;
    }
  }

  /**
   * Internal-only entry point for a future cross-account step-up command.
   * The caller must have resolved the trusted actor, acquired both user
   * locks in stable order, and verified membership, session and fresh proof
   * in this same transaction. This method does not verify MFA or membership.
   * Keep the legacy operator restrictions until the policy migration is reviewed.
   * Do not catch command failures inside the enclosing transaction.
   */
  async transitionWithinTransaction(
    tx: Prisma.TransactionClient,
    actorId: string,
    input: unknown,
  ): Promise<AdminAccountStatusResult> {
    const operators = this.requireLegacyOperator(actorId);
    const { targetId, action, expectedStatus, reasonCode } =
      adminAccountStatusCommandSchema.parse(input);
    if (actorId.toLowerCase() === targetId.toLowerCase()) {
      throw new ForbiddenException('Cross-account command cannot target the operator');
    }
    return this.executeLocked(
      tx,
      actorId,
      targetId,
      action,
      expectedStatus,
      reasonCode,
      operators,
      true,
    );
  }

  private requireLegacyOperator(actorId: string): ReadonlySet<string> {
    const operators = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    // Check operator allowlist before looking up the target (no user enumeration).
    if (!hasAdminPermission('ADMIN', 'admin.accounts.manage', actorId, operators)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return operators;
  }

  private async executeLocked(
    tx: Prisma.TransactionClient,
    actorId: string,
    targetId: string,
    action: AccountStatusAction,
    expectedStatus: AccountStatus,
    reasonCode: AdminAccountStatusReasonCode,
    operators: ReadonlySet<string>,
    prelocked: boolean,
  ): Promise<AdminAccountStatusResult> {
    // Re-read both rows. The composed path expects pre-acquired locks;
    // NOWAIT avoids waiting on an unexpected conflicting user lock after
    // the caller has obtained membership/session/factor locks. It is not
    // proof that the caller previously acquired these locks.
    const lock = prelocked ? Prisma.sql`FOR UPDATE NOWAIT` : Prisma.sql`FOR UPDATE`;
    // Stable lock order prevents opposite-direction request deadlocks.
    // Both actor role and target state are re-read from locked DB rows.
    const rowIds = Array.from(new Set([actorId, targetId])).sort();
    const locked = new Map<string, LockedUserRow>();
    for (const id of rowIds) {
      const rows = await tx.$queryRaw<LockedUserRow[]>`
      SELECT "id", "role", "status", "deleted_at" AS "deletedAt"
      FROM "users"
      WHERE "id" = ${id}
      ${lock}
    `;
      if (rows[0]) locked.set(id, rows[0]);
    }

    const actor = locked.get(actorId);
    if (!actor || actor.deletedAt || actor.status !== 'ACTIVE' || actor.role !== 'ADMIN') {
      throw new ForbiddenException('Invalid operator');
    }
    const target = locked.get(targetId);
    if (!target || target.deletedAt) throw new NotFoundException('Account not found');

    const decision = decideLockedAccountStatusTransition({
      actor: { id: actor.id, role: actor.role },
      target: { id: target.id, role: target.role, status: target.status },
      action,
      expectedStatus,
      operatorIds: operators,
    });
    if (decision.kind === 'unchanged') {
      return { kind: 'unchanged', status: decision.status };
    }

    // Advance fence on BOTH suspension and reactivation. A JWT minted
    // during suspension must not later become valid on reactivation.
    const fence = new Date();
    const updated = await tx.user.updateMany({
      where: { id: targetId, deletedAt: null, status: decision.from },
      data: { status: decision.to, authInvalidatedAt: fence },
    });
    if (updated.count !== 1) throw new ConflictException('Account status changed');

    // Revoke on BOTH transitions: a manually SUSPENDED account with
    // lingering credentials must not regain them on reactivation.
    // Writers first lock the same user row inside their transactions.
    await tx.session.deleteMany({ where: { userId: targetId } });
    await tx.refreshTokenFamily.updateMany({
      where: { userId: targetId },
      data: { revokedAt: fence },
    });
    await tx.refreshToken.updateMany({
      where: { userId: targetId },
      data: { revoked: true },
    });
    // The audit insert is mandatory and part of this transaction: a
    // failure rolls back BOTH the account change and revocations.
    await tx.adminAccountStatusAudit.create({
      data: {
        actorId,
        targetId,
        action,
        fromStatus: decision.from,
        toStatus: decision.to,
        reasonCode,
      },
    });
    return { kind: 'changed', status: decision.to };
  }
}
