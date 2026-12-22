import type { Prisma } from '#prisma/client';
import { adminReviewEventType } from '../domain/outbox-event.policy.js';

export const pendingReviewSource: Prisma.TrainerApplicationWhereInput = {
  status: 'PENDING',
  applicant: {
    is: {
      status: 'ACTIVE',
      deletedAt: null,
      role: 'ATHLETE',
      emailVerified: true,
      OR: [{ trainerProfile: null }, { trainerProfile: { is: { isActive: false } } }],
    },
  },
};

export function adminInboxWhere(recipientId: string, now: Date): Prisma.NotificationWhereInput {
  return {
    recipientId,
    scope: 'ADMIN',
    category: 'ACCOUNT',
    type: adminReviewEventType,
    templateKey: adminReviewEventType,
    recipient: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
    trainerRelationshipId: null,
    programAssignmentId: null,
    resourceType: null,
    resourceId: null,
    trainerApplication: { is: pendingReviewSource },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}
