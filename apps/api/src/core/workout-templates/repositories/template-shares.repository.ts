import { readReceivedTemplate } from './shared-template-workout-source.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '#prisma/client';
import { PrismaService } from '#infra/database/index';
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import {
  canGrantTemplateShare,
  canRevokeTemplateShare,
} from '../domain/template-sharing.policy.js';
import type { GrantTemplateShareDto, TemplateShareListDto } from '../dto/template-share.dto.js';
import { workoutTemplateRevision } from '../policies/workout-template-revision.js';
import { workoutTemplateSelect } from '../selects/workout-template.select.js';

const receiptSelect = {
  id: true,
  templateId: true,
  relationshipId: true,
  trainerId: true,
  athleteId: true,
  revision: true,
  grantedAt: true,
  revokedAt: true,
  revokedById: true,
} satisfies Prisma.WorkoutTemplateShareSelect;

@Injectable()
export class TemplateSharesRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_CAPABILITIES_READER) private readonly capabilities: AccountCapabilitiesReader,
  ) {}

  private async transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.prisma.$transaction(work);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2003', 'P2025', 'P2034'].includes(error.code)
      )
        throw new ConflictException('Template sharing changed; review before retrying');
      throw error;
    }
  }
  private async account(tx: Prisma.TransactionClient, id: string) {
    // Existing relationship mutations can acquire the relationship before
    // participant rows. Do not wait for a contested capability row.
    const caps = await this.capabilities.getAccountCapabilitiesForWrite(tx, id, 'skip-locked');
    if (!caps.athlete || caps.admin)
      throw new ForbiddenException('Template sharing is not available');
    return { id, ...caps };
  }
  grant(trainerId: string, input: GrantTemplateShareDto) {
    return this.transaction(async (tx) => {
      const initial = await tx.trainerAthleteRelationship.findFirst({
        where: { id: input.relationshipId, trainerId, status: 'ACTIVE' },
        select: { id: true, athleteId: true, trainerId: true, status: true },
      });
      if (!initial || initial.athleteId === trainerId)
        throw new NotFoundException('Active relationship not found');
      const accounts = [];
      // Shared Account locks serialize grants with template edits and account
      // moderation. Deterministic order and skip-locked prevent reverse waits.
      for (const id of [trainerId, initial.athleteId].sort())
        accounts.push(await this.account(tx, id));
      const trainer = accounts.find((account) => account.id === trainerId)!;
      const athlete = accounts.find((account) => account.id === initial.athleteId)!;
      if (!trainer.trainer) throw new ForbiddenException('Current Trainer capability is required');
      const template = await tx.workoutTemplate.findFirst({
        where: { id: input.templateId, ownerId: trainerId },
        select: workoutTemplateSelect,
      });
      if (!template) throw new NotFoundException('Workout template not found');
      const revision = workoutTemplateRevision(template);
      if (template.archivedAt || revision !== input.expectedRevision)
        throw new ConflictException('Template changed or is archived');
      if (
        !template.exercises.length ||
        template.exercises.length > 40 ||
        template.exercises.some((ex) => !ex.sets.length || ex.sets.length > 50) ||
        template.exercises.reduce((n, ex) => n + ex.sets.length, 0) > 200
      )
        throw new BadRequestException('Template must contain a complete bounded prescription');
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
              (ex.source === 'TRAINER_CUSTOM' && ex.createdById === trainerId)),
        );
      if (!shareablePrescription)
        throw new BadRequestException('Template contains unavailable or private exercises');
      const relationship = await tx.$queryRaw<Array<typeof initial>>`
    SELECT "id","trainer_id" AS "trainerId","athlete_id" AS "athleteId","status"
    FROM "trainer_athletes"
    WHERE "id"=${initial.id} AND "trainer_id"=${trainerId} AND "athlete_id"=${athlete.id}
      AND "status"='ACTIVE' FOR SHARE SKIP LOCKED
   `;
      if (relationship.length !== 1)
        throw new ConflictException('Relationship changed; review before retrying');
      if (
        !canGrantTemplateShare(trainerId, input.expectedRevision, {
          trainer,
          athlete,
          relationship: relationship[0]!,
          source: {
            id: template.id,
            ownerId: trainerId,
            archivedAt: template.archivedAt,
            revision,
          },
          shareablePrescription,
        })
      )
        throw new ForbiddenException('Template sharing is not available');
      const where = { trainerId, templateId: template.id, revokedAt: null };
      if ((await tx.workoutTemplateShare.count({ where })) >= 100)
        throw new ConflictException('Open template share limit reached');
      const existing = await tx.workoutTemplateShare.findFirst({
        where: { ...where, relationshipId: initial.id },
        select: { id: true },
      });
      if (existing) throw new ConflictException('An open share already exists');
      return tx.workoutTemplateShare.create({
        data: {
          trainerId,
          athleteId: athlete.id,
          relationshipId: initial.id,
          templateId: template.id,
          revision,
        },
        select: receiptSelect,
      });
    });
  }
  list(actorId: string, query: TemplateShareListDto) {
    return this.transaction(async (tx) => {
      await this.account(tx, actorId);
      const where = query.direction === 'issued' ? { trainerId: actorId } : { athleteId: actorId };
      const skip = (query.page - 1) * query.limit;
      const total = await tx.workoutTemplateShare.count({ where });
      const data = await tx.workoutTemplateShare.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
        select: receiptSelect,
      });
      return {
        data,
        meta: { total, skip, take: query.limit, totalPages: Math.ceil(total / query.limit) },
      };
    });
  }
  content(actorId: string, id: string) {
    return this.transaction(async (tx) => {
      const { receipt, template } = await readReceivedTemplate(tx, this.capabilities, actorId, id);
      return {
        shareId: receipt.id,
        revision: receipt.revision,
        title: template.title,
        notes: template.notes,
        exercises: template.exercises,
      };
    });
  }
  revoke(actorId: string, id: string) {
    return this.transaction(async (tx) => {
      const actor = await this.account(tx, actorId);
      const scope = { id, OR: [{ trainerId: actorId }, { athleteId: actorId }] };
      const receipt = await tx.workoutTemplateShare.findFirst({
        where: scope,
        select: receiptSelect,
      });
      if (!receipt) throw new NotFoundException('Template share not found');
      if (receipt.revokedAt !== null) return receipt;
      if (!canRevokeTemplateShare(actor, receipt))
        throw new ForbiddenException('Template sharing is not available');
      const result = await tx.workoutTemplateShare.updateMany({
        where: { ...scope, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actorId },
      });
      // A concurrent revoker or source mutation may have won. Preserve its audit.
      const current = await tx.workoutTemplateShare.findFirst({
        where: scope,
        select: receiptSelect,
      });
      if (!current || (!result.count && !current.revokedAt))
        throw new ConflictException('Template sharing changed');
      return current;
    });
  }
}
