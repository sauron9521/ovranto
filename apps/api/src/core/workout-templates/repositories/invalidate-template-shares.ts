import type { Prisma } from '#prisma/client';

/** Caller holds the template owner's Account write lock. This is part of
 * the same transaction as the source mutation, never an asynchronous job. */
export async function invalidateTemplateShares(
  tx: Prisma.TransactionClient,
  trainerId: string,
  templateIds: string[],
) {
  if (!templateIds.length) return;
  await tx.workoutTemplateShare.updateMany({
    where: { trainerId, templateId: { in: templateIds }, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: trainerId },
  });
}
