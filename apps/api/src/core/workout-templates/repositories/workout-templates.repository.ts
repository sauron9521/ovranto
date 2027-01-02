import { invalidateTemplateShares } from './invalidate-template-shares.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '#prisma/client';
import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import { PrismaService } from '#infra/database/index';
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import {
  buildExerciseVisibilityWhere,
  workoutExerciseReferenceSelect,
} from '#core/exercises/public-api';
import { templateDestinationAccess } from '../domain/template-ownership.policy.js';
import {
  templateSnapshot,
  workoutTemplateRevision,
} from '../policies/workout-template-revision.js';
import {
  workoutTemplateSelect,
  workoutTemplateSummarySelect,
  type WorkoutTemplatePayload,
} from '../selects/workout-template.select.js';
import type {
  CreateWorkoutTemplateDto,
  UpdateWorkoutTemplateDto,
  MoveWorkoutTemplateDto,
  CloneWorkoutTemplateDto,
  ReorderWorkoutTemplatesDto,
  WorkoutTemplateListDto,
} from '../dto/workout-template.dto.js';

const limit = 100;
const intMax = 2147483647;
function assertRevision(row: WorkoutTemplatePayload, expected: string) {
  if (workoutTemplateRevision(row) !== expected)
    throw new ConflictException('Template changed; review the current version');
}
function assertContent(input: CreateWorkoutTemplateDto | UpdateWorkoutTemplateDto) {
  if (input.exercises.reduce((n, ex) => n + ex.sets.length, 0) > 200)
    throw new BadRequestException('A template may contain at most 200 sets');
}
@Injectable()
export class WorkoutTemplatesRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_CAPABILITIES_READER) private readonly capabilities: AccountCapabilitiesReader,
  ) {}
  private async authorize(ownerId: string, tx: Prisma.TransactionClient, mode: 'read' | 'write') {
    const caps =
      mode === 'write'
        ? await this.capabilities.getAccountCapabilitiesForWrite(tx, ownerId)
        : await this.capabilities.getAccountCapabilities(ownerId, tx);
    if (!caps.athlete || caps.admin)
      throw new ForbiddenException('Workout template library is not available');
  }
  private async write<T>(ownerId: string, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.authorize(ownerId, tx, 'write');
        return operation(tx);
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2002', 'P2003', 'P2025', 'P2034'))
        throw new ConflictException('Template library changed; reload before retrying');
      throw error;
    }
  }
  private async folder(
    tx: Prisma.TransactionClient,
    ownerId: string,
    folderId: string | null,
    write: boolean,
  ) {
    if (folderId === null) return;
    const row = await tx.templateFolder.findFirst({
      where: { id: folderId, ownerId },
      select: { id: true, ownerId: true, archivedAt: true },
    });
    if (!row) throw new NotFoundException('Template folder not found');
    if (
      write &&
      templateDestinationAccess({ id: ownerId, canUseLibrary: true }, folderId, row) !== 'allowed'
    )
      throw new ConflictException('Template folder is archived');
  }
  private async owned(
    tx: Prisma.TransactionClient,
    ownerId: string,
    id: string,
    expected?: string,
  ) {
    const row = await tx.workoutTemplate.findFirst({
      where: { id, ownerId },
      select: workoutTemplateSelect,
    });
    if (!row) throw new NotFoundException('Workout template not found');
    if (expected !== undefined) {
      if (row.archivedAt) throw new ConflictException('Workout template is archived');
      assertRevision(row, expected);
    }
    return row;
  }
  private async position(tx: Prisma.TransactionClient, ownerId: string, folderId: string | null) {
    await this.folder(tx, ownerId, folderId, true);
    const where = { ownerId, folderId, archivedAt: null };
    if ((await tx.workoutTemplate.count({ where })) >= limit)
      throw new ConflictException('Active template list limit reached');
    const last = await tx.workoutTemplate.findFirst({
      where,
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    const next = (last?.sortOrder ?? -1) + 1;
    if (next > intMax) throw new ConflictException('Template order must be compacted');
    return next;
  }
  private async snapshots(tx: Prisma.TransactionClient, ownerId: string, ids: string[]) {
    const unique = [...new Set(ids)].sort();
    if (!unique.length)
      return new Map<
        string,
        {
          id: string;
          name: string;
          exerciseType: WorkoutTemplatePayload['exercises'][number]['exerciseTypeSnapshot'];
        }
      >();
    // Same lock order as workout creation: owner/account, then sorted exercise
    // rows. A private library accepts global and own catalog entries only.
    await tx.$queryRaw`SELECT "id" FROM "exercises" WHERE "id" IN (${Prisma.join(unique)}) ORDER BY "id" FOR SHARE`;
    const rows = await tx.exercise.findMany({
      where: {
        AND: [
          { id: { in: unique }, isArchived: false },
          buildExerciseVisibilityWhere(
            { id: ownerId, role: 'ATHLETE' },
            { activeTrainerIds: [], activeAthleteIds: [] },
          ),
        ],
      },
      select: workoutExerciseReferenceSelect,
    });
    if (rows.length !== unique.length)
      throw new BadRequestException('One or more exercises are not available');
    return new Map(rows.map((row) => [row.id, row]));
  }
  private async nested(
    tx: Prisma.TransactionClient,
    ownerId: string,
    input: CreateWorkoutTemplateDto | UpdateWorkoutTemplateDto,
  ) {
    assertContent(input);
    const snapshots = await this.snapshots(
      tx,
      ownerId,
      input.exercises.map((ex) => ex.exerciseId),
    );
    return input.exercises.map((ex, sortOrder) => {
      const snapshot = snapshots.get(ex.exerciseId)!;
      return {
        exerciseId: snapshot.id,
        exerciseNameSnapshot: snapshot.name,
        exerciseTypeSnapshot: snapshot.exerciseType,
        sortOrder,
        notes: ex.notes ?? null,
        sets: {
          create: ex.sets.map((set, index) => ({
            ...set,
            notes: set.notes ?? null,
            setNumber: index + 1,
          })),
        },
      };
    });
  }
  async list(ownerId: string, query: WorkoutTemplateListDto) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.authorize(ownerId, tx, 'read');
        const folderId = query.folderId ?? null;
        await this.folder(tx, ownerId, folderId, false);
        const where: Prisma.WorkoutTemplateWhereInput = {
          ownerId,
          folderId,
          ...(query.status === 'all'
            ? {}
            : { archivedAt: query.status === 'active' ? null : { not: null } }),
        };
        const skip = (query.page - 1) * query.limit;
        const total = await tx.workoutTemplate.count({ where });
        const data = await tx.workoutTemplate.findMany({
          where,
          skip,
          take: query.limit,
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: workoutTemplateSummarySelect,
        });
        return {
          data,
          meta: { total, skip, take: query.limit, totalPages: Math.ceil(total / query.limit) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async findOne(ownerId: string, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.authorize(ownerId, tx, 'read');
        return templateSnapshot(await this.owned(tx, ownerId, id));
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  create(ownerId: string, input: CreateWorkoutTemplateDto) {
    return this.write(ownerId, async (tx) => {
      const sortOrder = await this.position(tx, ownerId, input.folderId);
      const exercises = await this.nested(tx, ownerId, input);
      return templateSnapshot(
        await tx.workoutTemplate.create({
          data: {
            ownerId,
            folderId: input.folderId,
            title: input.title,
            notes: input.notes ?? null,
            sortOrder,
            exercises: { create: exercises },
          },
          select: workoutTemplateSelect,
        }),
      );
    });
  }
  update(ownerId: string, id: string, input: UpdateWorkoutTemplateDto) {
    return this.write(ownerId, async (tx) => {
      await this.owned(tx, ownerId, id, input.expectedRevision);
      const exercises = await this.nested(tx, ownerId, input);
      // Complete replacement of private prescription rows. No external links to
      // child IDs exist; workout application must always copy the snapshot.
      await invalidateTemplateShares(tx, ownerId, [id]);
      await tx.workoutTemplateExercise.deleteMany({
        where: { templateId: id, template: { ownerId, archivedAt: null } },
      });
      return templateSnapshot(
        await tx.workoutTemplate.update({
          where: { id, ownerId, archivedAt: null },
          data: {
            title: input.title,
            notes: input.notes ?? null,
            exercises: { create: exercises },
          },
          select: workoutTemplateSelect,
        }),
      );
    });
  }
  move(ownerId: string, id: string, input: MoveWorkoutTemplateDto) {
    return this.write(ownerId, async (tx) => {
      const row = await this.owned(tx, ownerId, id, input.expectedRevision);
      if (row.folderId === input.folderId) return templateSnapshot(row);
      const sortOrder = await this.position(tx, ownerId, input.folderId);
      await invalidateTemplateShares(tx, ownerId, [id]);
      return templateSnapshot(
        await tx.workoutTemplate.update({
          where: { id, ownerId, archivedAt: null },
          data: { folderId: input.folderId, sortOrder },
          select: workoutTemplateSelect,
        }),
      );
    });
  }
  clone(ownerId: string, id: string, input: CloneWorkoutTemplateDto) {
    return this.write(ownerId, async (tx) => {
      const row = await this.owned(tx, ownerId, id, input.expectedRevision);
      const sortOrder = await this.position(tx, ownerId, input.folderId);
      if (
        row.exercises.length > 40 ||
        row.exercises.some((ex) => ex.sets.length > 50) ||
        row.exercises.reduce((n, ex) => n + ex.sets.length, 0) > 200
      )
        throw new BadRequestException('Template exceeds supported size');
      await this.snapshots(
        tx,
        ownerId,
        row.exercises.map((ex) => ex.exerciseId),
      );
      const exercises = row.exercises.map(({ id: _id, sets, ...ex }, sortOrder) => ({
        ...ex,
        sortOrder,
        sets: { create: sets.map(({ id: _setId, ...set }, i) => ({ ...set, setNumber: i + 1 })) },
      }));
      return templateSnapshot(
        await tx.workoutTemplate.create({
          data: {
            ownerId,
            folderId: input.folderId,
            title: input.title,
            notes: row.notes,
            sortOrder,
            exercises: { create: exercises },
          },
          select: workoutTemplateSelect,
        }),
      );
    });
  }
  archive(ownerId: string, id: string, expectedRevision: string) {
    return this.write(ownerId, async (tx) => {
      await this.owned(tx, ownerId, id, expectedRevision);
      await invalidateTemplateShares(tx, ownerId, [id]);
      return templateSnapshot(
        await tx.workoutTemplate.update({
          where: { id, ownerId, archivedAt: null },
          data: { archivedAt: new Date() },
          select: workoutTemplateSelect,
        }),
      );
    });
  }
  reorder(ownerId: string, input: ReorderWorkoutTemplatesDto) {
    return this.write(ownerId, async (tx) => {
      await this.folder(tx, ownerId, input.folderId, true);
      const where = { ownerId, folderId: input.folderId, archivedAt: null };
      const rows = await tx.workoutTemplate.findMany({
        where,
        take: limit + 1,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: workoutTemplateSummarySelect,
      });
      const ids = rows.map((row) => row.id);
      if (
        ids.length > limit ||
        ids.length !== input.expectedIds.length ||
        ids.some((id, i) => id !== input.expectedIds[i])
      )
        throw new ConflictException('Template order changed; reload before retrying');
      if (
        input.templateIds.length !== ids.length ||
        new Set(input.templateIds).size !== ids.length ||
        input.templateIds.some((id) => !ids.includes(id))
      )
        throw new BadRequestException(
          'Template order must contain every active template exactly once',
        );
      if (rows.every((row, i) => row.id === input.templateIds[i] && row.sortOrder === i))
        return { data: rows };
      const offset = Math.max(-1, ...rows.map((row) => row.sortOrder)) + 1;
      if (offset + rows.length > intMax)
        throw new ConflictException('Template order exceeds supported range');
      await invalidateTemplateShares(tx, ownerId, ids);
      for (const [i, id] of input.templateIds.entries())
        await tx.workoutTemplate.update({
          where: { id, ...where },
          data: { sortOrder: offset + i },
        });
      for (const [i, id] of input.templateIds.entries())
        await tx.workoutTemplate.update({ where: { id, ...where }, data: { sortOrder: i } });
      return {
        data: await tx.workoutTemplate.findMany({
          where,
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: workoutTemplateSummarySelect,
        }),
      };
    });
  }
}
