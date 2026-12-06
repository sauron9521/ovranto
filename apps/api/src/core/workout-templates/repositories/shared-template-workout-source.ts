import { NotFoundException } from '@nestjs/common';
import { Prisma } from '#prisma/client';
import type { AccountCapabilitiesReader } from '#core/accounts/public-api';
import { canUseTemplateShare } from '../domain/template-sharing.policy.js';
import { workoutTemplateRevision } from '../policies/workout-template-revision.js';
import { workoutTemplateSelect } from '../selects/workout-template.select.js';

/** Recipient-only authorization. All locks remain held through the
 * consuming transaction's commit. Resource checks fail closed on contention.
 * Never use the metadata listing as an authorization source. */
export async function readReceivedTemplate(
  tx: Prisma.TransactionClient,
  capabilities: AccountCapabilitiesReader,
  athleteId: string,
  shareId: string,
  expectedRevision?: string,
) {
  const unavailable = () => new NotFoundException('Shared template not found');
  const scope = { id: shareId, athleteId, revokedAt: null };
  const candidate = await tx.workoutTemplateShare.findFirst({
    where: scope,
    select: { trainerId: true },
  });
  if (!candidate || candidate.trainerId === athleteId) throw unavailable();

  const participants = [];
  for (const id of [athleteId, candidate.trainerId].sort()) {
    try {
      const caps = await capabilities.getAccountCapabilitiesForWrite(tx, id, 'skip-locked');
      participants.push({ id, ...caps });
    } catch (error) {
      if (error instanceof NotFoundException) throw unavailable();
      throw error;
    }
  }
  const trainer = participants.find((account) => account.id === candidate.trainerId)!;
  const athlete = participants.find((account) => account.id === athleteId)!;
  if (!trainer.trainer || !trainer.athlete || trainer.admin || !athlete.athlete || athlete.admin)
    throw unavailable();

  const receipt = await tx.workoutTemplateShare.findFirst({
    where: { ...scope, trainerId: trainer.id },
  });
  if (!receipt || (expectedRevision !== undefined && receipt.revision !== expectedRevision))
    throw unavailable();
  const template = await tx.workoutTemplate.findFirst({
    where: { id: receipt.templateId, ownerId: trainer.id, archivedAt: null },
    select: workoutTemplateSelect,
  });
  if (
    !template ||
    !template.exercises.length ||
    template.exercises.length > 40 ||
    template.exercises.some((ex) => !ex.sets.length || ex.sets.length > 50) ||
    template.exercises.reduce((n, ex) => n + ex.sets.length, 0) > 200
  )
    throw unavailable();
  const revision = workoutTemplateRevision(template);
  const ids = [...new Set(template.exercises.map((ex) => ex.exerciseId))].sort();
  const exercises = await tx.$queryRaw<
    Array<{ id: string; source: string; createdById: string | null; isArchived: boolean }>
  >`
    SELECT "id","source","created_by_id" AS "createdById","is_archived" AS "isArchived"
    FROM "exercises" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR SHARE SKIP LOCKED
  `;
  const shareablePrescription =
    exercises.length === ids.length &&
    exercises.every(
      (ex) =>
        !ex.isArchived &&
        (ex.source === 'GLOBAL' ||
          (ex.source === 'TRAINER_CUSTOM' && ex.createdById === trainer.id)),
    );
  const relationships = await tx.$queryRaw<
    Array<{ id: string; trainerId: string; athleteId: string; status: 'ACTIVE' }>
  >`
    SELECT "id","trainer_id" AS "trainerId","athlete_id" AS "athleteId","status"
    FROM "trainer_athletes" WHERE "id"=${receipt.relationshipId}
    AND "trainer_id"=${trainer.id} AND "athlete_id"=${athleteId} AND "status"='ACTIVE'
    FOR SHARE SKIP LOCKED
  `;
  // Account locks serialize all normal receipt/source writes. The final
  // receipt lock also prevents a concurrent direct receipt mutation.
  const shares = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "workout_template_shares" WHERE "id"=${shareId}
    AND "athlete_id"=${athleteId} AND "revoked_at" IS NULL FOR SHARE SKIP LOCKED
  `;
  const current = await tx.workoutTemplateShare.findFirst({ where: scope });
  if (
    !current ||
    shares.length !== 1 ||
    relationships.length !== 1 ||
    !canUseTemplateShare(athleteId, current, {
      trainer,
      athlete,
      relationship: relationships[0]!,
      source: { id: template.id, ownerId: trainer.id, archivedAt: template.archivedAt, revision },
      shareablePrescription,
    }) ||
    (expectedRevision !== undefined && current.revision !== expectedRevision)
  )
    throw unavailable();
  return { receipt: current, template };
}
