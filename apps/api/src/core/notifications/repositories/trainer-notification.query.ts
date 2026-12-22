import type { Prisma, TrainerAthleteRelationshipStatus } from '#prisma/client';
import { trainerEventTypes, type TrainerEventType } from '../domain/outbox-event.policy.js';
import {
  ordinaryNotificationParticipantWhere,
  ordinaryNotificationTrainerWhere,
} from './ordinary-notification-eligibility.query.js';

const statuses: Record<TrainerEventType, TrainerAthleteRelationshipStatus> = {
  'trainer.invitation.created': 'PENDING',
  'trainer.invitation.accepted': 'ACTIVE',
  'trainer.invitation.declined': 'DECLINED',
  'trainer.invitation.cancelled': 'CANCELLED',
  'trainer.relationship.terminated': 'TERMINATED',
};

// One predicate for dispatch and all Inbox reads/writes. Historical notices
// have no target; the projection may expose only an active owner-trainer target.
export function trainerNotificationSourceWhere(
  type: TrainerEventType,
  recipientId: string,
): Prisma.TrainerAthleteRelationshipWhereInput {
  const status = statuses[type];
  const open = status === 'PENDING' || status === 'ACTIVE';
  const routing: Prisma.TrainerAthleteRelationshipWhereInput =
    type === 'trainer.invitation.accepted' || type === 'trainer.invitation.declined'
      ? { initiatedById: recipientId }
      : type === 'trainer.relationship.terminated'
        ? { endedById: { not: recipientId } }
        : { initiatedById: { not: recipientId } };
  return {
    status,
    AND: [
      routing,
      {
        OR: [
          {
            trainerId: recipientId,
            trainer: { is: ordinaryNotificationTrainerWhere() },
            ...(open ? { athlete: { is: ordinaryNotificationParticipantWhere() } } : {}),
          },
          {
            athleteId: recipientId,
            athlete: { is: ordinaryNotificationParticipantWhere() },
            ...(open ? { trainer: { is: ordinaryNotificationTrainerWhere() } } : {}),
          },
        ],
      },
    ],
  };
}

export function trainerInboxWhere(recipientId: string): Prisma.NotificationWhereInput[] {
  return trainerEventTypes.map((type) => ({
    type,
    category: 'TRAINER',
    templateKey: type,
    trainerApplicationId: null,
    programAssignmentId: null,
    trainerRelationship: { is: trainerNotificationSourceWhere(type, recipientId) },
  }));
}

export function trainerEventStatus(type: TrainerEventType) {
  return statuses[type];
}
