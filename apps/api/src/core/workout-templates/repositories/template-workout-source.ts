import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import { workoutTemplateRevision } from '../policies/workout-template-revision.js';
import { workoutTemplateSelect } from '../selects/workout-template.select.js';

/**
 * Narrow source contract for personal Workout creation. Caller MUST hold the
 * current eligible owner's Account write lock through the final Workout insert.
 * Template mutations use that same lock. Catalog authorization remains the
 * consuming Workout transaction's responsibility.
 */
export async function readOwnedTemplateForWorkout(
  tx: Prisma.TransactionClient,
  ownerId: string,
  templateId: string,
  expectedRevision: string,
) {
  const template = await tx.workoutTemplate.findFirst({
    where: { id: templateId, ownerId },
    select: workoutTemplateSelect,
  });
  if (!template) throw new NotFoundException('Workout template not found');
  if (template.archivedAt !== null || workoutTemplateRevision(template) !== expectedRevision)
    throw new ConflictException('Template changed or is archived; review the current version');
  return template;
}
