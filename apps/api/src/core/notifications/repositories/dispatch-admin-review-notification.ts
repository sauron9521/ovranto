import { Prisma } from '#prisma/client';
import { legacyMembershipPermissionFilter } from '#common/rbac/legacy-admin-membership.policy';
import { reviewOperatorIds } from '../domain/admin-notification.policy.js';
import { pendingReviewSource } from './admin-notification.query.js';
import { adminReviewEventType, type ValidatedOutboxEvent } from '../domain/outbox-event.policy.js';

type Event = Extract<ValidatedOutboxEvent, { type: typeof adminReviewEventType }>;

export async function dispatchAdminReviewNotification(
  tx: Prisma.TransactionClient,
  eventId: string,
  event: Event,
  config: unknown,
) {
  const id = event.payload.aggregate.id;
  const locked = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM trainer_applications WHERE id = ${id} FOR SHARE`;
  if (!locked.length) return { result: 'skipped', code: 'SOURCE_INELIGIBLE' } as const;
  const source = await tx.trainerApplication.findUniqueOrThrow({
    where: { id },
    select: { userId: true, createdAt: true },
  });
  if (
    source.userId !== event.actorUserId ||
    source.createdAt.getTime() !== event.occurredAt.getTime()
  ) {
    return { result: 'dead_letter', code: 'SOURCE_MISMATCH' } as const;
  }
  const candidates = reviewOperatorIds(config).filter((candidate) => candidate !== source.userId);
  if (!candidates.length) return { result: 'skipped', code: 'RECIPIENT_INELIGIBLE' } as const;
  const lockedUsers = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM users WHERE id IN (${Prisma.join([...candidates, source.userId].sort())}) ORDER BY id FOR SHARE`;
  const eligible = await tx.trainerApplication.findFirst({
    where: { id, ...pendingReviewSource },
    select: { id: true },
  });
  if (!eligible) return { result: 'skipped', code: 'SOURCE_INELIGIBLE' } as const;
  // The sorted User locks above are held through fanout. The approved
  // membership writer uses the same User-first fence, so the relation filter
  // observes the committed membership before materializing any recipient.
  // An allowlisted UUID absent from the locking statement must not become
  // a recipient if its User appears before the subsequent read.
  const lockedCandidates = lockedUsers.map(({ id }) => id).filter((id) => id !== source.userId);
  if (!lockedCandidates.length) return { result: 'skipped', code: 'RECIPIENT_INELIGIBLE' } as const;
  const operators = await tx.user.findMany({
    where: {
      id: { in: lockedCandidates },
      role: 'ADMIN',
      status: 'ACTIVE',
      deletedAt: null,
      ...legacyMembershipPermissionFilter('admin.accounts.manage'),
    },
    select: { id: true },
  });
  if (!operators.length) return { result: 'skipped', code: 'RECIPIENT_INELIGIBLE' } as const;
  // Outbox row lock serializes fanout. Validate replay before inserting
  // anything, so a conflicting existing row cannot commit partial fanout.
  const existing = await tx.notification.findMany({
    where: { eventId, scope: 'ADMIN' },
    select: {
      type: true,
      templateKey: true,
      category: true,
      trainerApplicationId: true,
      trainerRelationshipId: true,
      programAssignmentId: true,
      resourceId: true,
      resourceType: true,
    },
  });
  if (
    existing.some(
      (row) =>
        row.type !== event.type ||
        row.templateKey !== event.type ||
        row.category !== 'ACCOUNT' ||
        row.trainerApplicationId !== id ||
        row.trainerRelationshipId !== null ||
        row.programAssignmentId !== null ||
        row.resourceId !== null ||
        row.resourceType !== null,
    )
  ) {
    return { result: 'dead_letter', code: 'INBOX_CONFLICT' } as const;
  }
  await tx.notification.createMany({
    data: operators.map((operator) => ({
      eventId,
      recipientId: operator.id,
      scope: 'ADMIN',
      category: 'ACCOUNT',
      type: event.type,
      templateKey: event.type,
      trainerApplicationId: id,
    })),
    skipDuplicates: true,
  });
  return { result: 'processed', code: null } as const;
}
