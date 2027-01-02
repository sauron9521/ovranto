import { Injectable } from '@nestjs/common';

import { Prisma, type TrainerApplicationStatus } from '#prisma/client';
import { publishOutboxEvent } from '#core/notifications/public-api';
import { legacyMembershipPermitsLockedOwner } from '#common/rbac/legacy-admin-membership.policy';
import { PrismaService } from '#infra/database/index';

import { trainerApplicationAdminSelect } from '../selects/trainer-application.admin-select.js';

import type { TrainerReviewAction } from '../domain/trainer-application.lifecycle.js';

/** Prisma's PostgreSQL adapter reports a raw-query serialization failure as
 * P2010 with structured driver metadata rather than P2034. Recognize only the
 * genuine generated-client error and exact serialization SQLSTATE; do not
 * match error messages or general P2010 failures.
 */
function isRawReviewSerializationFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2010') {
    return false;
  }
  const meta = error.meta as
    { driverAdapterError?: { cause?: { kind?: unknown; originalCode?: unknown } } } | undefined;
  const driverMetadata = meta?.driverAdapterError?.cause;
  return (
    driverMetadata?.kind === 'TransactionWriteConflict' && driverMetadata.originalCode === '40001'
  );
}

@Injectable()
export class TrainerReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  private async isCurrentAdmin(tx: Prisma.TransactionClient, reviewerId: string): Promise<boolean> {
    // Keep the persisted authorization check and the protected operation in
    // the same transaction. A concurrent status/role change must wait.
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM users
      WHERE id = ${reviewerId}
        AND status = 'ACTIVE'
        AND role = 'ADMIN'
        AND deleted_at IS NULL
      FOR SHARE
    `;
    return (
      rows.length === 1 &&
      (await legacyMembershipPermitsLockedOwner(tx, reviewerId, 'admin.accounts.manage'))
    );
  }

  findPending(reviewerId: string) {
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.isCurrentAdmin(tx, reviewerId))) return null;
      return tx.trainerApplication.findMany({
        where: { status: 'PENDING' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 50,
        select: trainerApplicationAdminSelect,
      });
    });
  }

  decide(applicationId: string, reviewerId: string, action: TrainerReviewAction, reason: string) {
    const transaction = this.prisma.$transaction(
      async (tx) => {
        if (!(await this.isCurrentAdmin(tx, reviewerId))) {
          return { kind: 'forbidden' } as const;
        }

        const application = await tx.trainerApplication.findUnique({
          where: { id: applicationId },
          include: {
            applicant: {
              select: {
                role: true,
                deletedAt: true,
                emailVerified: true,
                trainerProfile: { select: { isActive: true } },
              },
            },
          },
        });
        if (!application) return { kind: 'missing' } as const;
        if (application.userId === reviewerId) return { kind: 'forbidden' } as const;

        // Retry is a true no-op only for identical actor+decision+reason.
        const desired: TrainerApplicationStatus =
          action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'REVOKED';
        if (application.status === desired) {
          const actor = action === 'REVOKE' ? application.revokedById : application.reviewerId;
          const storedReason =
            action === 'REVOKE' ? application.revokeReason : application.reviewReason;
          if (actor === reviewerId && storedReason === reason) {
            const existing = await tx.trainerApplication.findUniqueOrThrow({
              where: { id: applicationId },
              select: trainerApplicationAdminSelect,
            });
            return { kind: 'ok', record: existing } as const;
          }
          return { kind: 'conflict' } as const;
        }

        const previous = action === 'REVOKE' ? 'APPROVED' : 'PENDING';
        if (application.status !== previous) return { kind: 'conflict' } as const;

        if (
          action !== 'REVOKE' &&
          (application.applicant.deletedAt ||
            application.applicant.role !== 'ATHLETE' ||
            !application.applicant.emailVerified ||
            application.applicant.trainerProfile?.isActive)
        ) {
          return { kind: 'conflict' } as const;
        }

        if (action === 'REVOKE' && !application.applicant.trainerProfile?.isActive) {
          return { kind: 'conflict' } as const;
        }

        const now = new Date();
        const decisionData =
          action === 'REVOKE'
            ? { status: desired, revokedById: reviewerId, revokedAt: now, revokeReason: reason }
            : { status: desired, reviewerId, reviewedAt: now, reviewReason: reason };
        const changed = await tx.trainerApplication.updateMany({
          where: { id: applicationId, status: previous },
          data: decisionData,
        });
        if (changed.count !== 1) return { kind: 'conflict' } as const;

        if (action === 'APPROVE') {
          await tx.trainerProfile.upsert({
            where: { userId: application.userId },
            create: {
              userId: application.userId,
              isActive: true,
              approvedById: reviewerId,
              approvedAt: now,
            },
            update: {
              isActive: true,
              approvedById: reviewerId,
              approvedAt: now,
              revokedById: null,
              revokedAt: null,
            },
          });
        }
        if (action === 'REVOKE') {
          const profile = await tx.trainerProfile.updateMany({
            where: { userId: application.userId, isActive: true },
            data: { isActive: false, revokedAt: now, revokedById: reviewerId },
          });
          if (profile.count !== 1) {
            // Returning a conflict would COMMIT the application update. Throw
            // to roll back the whole serializable transaction instead.
            throw new Error('Trainer profile revocation invariant violated');
          }
        }

        const record = await tx.trainerApplication.findUniqueOrThrow({
          where: { id: applicationId },
          select: trainerApplicationAdminSelect,
        });
        await publishOutboxEvent(tx, {
          type:
            action === 'REVOKE' ? 'trainer.application.revoked' : 'trainer.application.reviewed',
          schemaVersion: 1,
          actorUserId: reviewerId,
          occurredAt: now,
          payload: { aggregate: { kind: 'TrainerApplication', id: record.id } },
        });
        return { kind: 'ok', record } as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    return transaction.catch((error: unknown) => {
      // The transaction has already rolled back. Never convert unrelated raw
      // query errors into a conflict or retry a privileged decision.
      if (isRawReviewSerializationFailure(error)) return { kind: 'concurrent' } as const;
      throw error;
    });
  }
}
