import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  ACCOUNT_CAPABILITIES_READER,
  type TrainerCapabilityWriteCheck,
} from '#core/accounts/public-api';
import { ProgramPublicationError } from '../domain/publication.policy.js';
import { assertPublishableVersion } from '../policies/assert-publication-structure.js';
import { isWorkoutOutsideDuration } from '../domain/duration.policy.js';
import { DraftVersionCreationConflict } from '../application/draft-version-creation.js';
import {
  DraftVersionStateChanged,
  normalizeDraftVersionChanges,
  type DraftVersionChanges,
} from '../application/draft-version-update.js';
import type { SaveTrainingProgramDraftDto } from '../dto/save-training-program-draft.dto.js';
import { draftContentRevision } from '../policies/draft-content-revision.js';
import { PrismaService } from '#infra/database/index';
import { trainerOwnedProgramWhere } from '../policies/training-program-owner-read.policy.js';
import { trainingProgramVersionSelect } from '../selects/training-program-version.select.js';
import { trainingProgramDraftAccessSelect } from '../selects/training-program-access.select.js';
import { trainingProgramVersionListSelect } from '../selects/training-program-query.select.js';
import { Prisma } from '#prisma/client';
import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';
import type { PublishedTrainingProgramVersionsQuery } from '../types/training-program.types.js';

// A failed parent update must roll back the version write before returning null.
class PublicationRolledBack extends Error {}

@Injectable()
export class TrainingProgramVersionRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_CAPABILITIES_READER)
    private readonly accountCapabilities: TrainerCapabilityWriteCheck,
  ) {}

  async findVersions(programId: string, trainerId: string) {
    return this.prisma.trainingProgramVersion.findMany({
      where: { programId, program: trainerOwnedProgramWhere(trainerId) },
      orderBy: { version: 'desc' },
      select: trainingProgramVersionListSelect,
    });
  }

  async findPublishedVersions(
    programId: string,
    trainerId: string,
    { beforeVersion, limit }: PublishedTrainingProgramVersionsQuery,
  ) {
    return this.prisma.trainingProgramVersion.findMany({
      where: {
        programId,
        program: trainerOwnedProgramWhere(trainerId),
        status: 'PUBLISHED',
        ...(beforeVersion === undefined ? {} : { version: { lt: beforeVersion } }),
      },
      orderBy: { version: 'desc' },
      take: limit + 1,
      select: trainingProgramVersionListSelect,
    });
  }

  async findVersionForEditing(id: string, where: Prisma.TrainingProgramVersionWhereInput = {}) {
    return this.prisma.trainingProgramVersion.findFirst({
      where: { AND: [{ id }, where] },
      select: trainingProgramDraftAccessSelect,
    });
  }

  async findVersionById(
    id: string,
    where: Prisma.TrainingProgramVersionWhereInput = {},
  ): Promise<TrainingProgramVersionPayload | null> {
    return this.prisma.trainingProgramVersion.findFirst({
      where: {
        AND: [{ id }, where],
      },
      select: trainingProgramVersionSelect,
    });
  }

  async findVersionByNumber(
    programId: string,
    version: number,
  ): Promise<TrainingProgramVersionPayload | null> {
    return this.prisma.trainingProgramVersion.findUnique({
      where: {
        programId_version: {
          programId,
          version,
        },
      },
      select: trainingProgramVersionSelect,
    });
  }

  async findDraftVersion(
    programId: string,
    trainerId: string,
  ): Promise<TrainingProgramVersionPayload | null> {
    return this.prisma.trainingProgramVersion.findFirst({
      where: {
        programId,
        program: trainerOwnedProgramWhere(trainerId),
        status: 'DRAFT',
      },
      select: trainingProgramVersionSelect,
    });
  }

  async createVersion(
    data: Prisma.TrainingProgramVersionCreateInput,
  ): Promise<TrainingProgramVersionPayload> {
    return this.prisma.trainingProgramVersion.create({
      data,
      select: trainingProgramVersionSelect,
    });
  }

  async updateDraftVersion(
    programId: string,
    versionId: string,
    trainerId: string,
    changes: DraftVersionChanges,
  ): Promise<TrainingProgramVersionPayload> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);

        if (typeof changes.durationWeeks === 'number') {
          await this.assertDraftDuration(tx, versionId, changes.durationWeeks);
        }

        return tx.trainingProgramVersion.update({
          where: {
            id: versionId,
            programId,
            status: 'DRAFT',
            program: { trainerId, status: { not: 'ARCHIVED' } },
          },
          data: changes,
          select: trainingProgramVersionSelect,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new DraftVersionStateChanged();
      }
      throw error;
    }
  }

  async saveDraftContent(
    programId: string,
    versionId: string,
    trainerId: string,
    input: SaveTrainingProgramDraftDto,
  ): Promise<TrainingProgramVersionPayload> {
    return this.prisma.$transaction(async (tx) => {
      // Same lock order as existing draft mutations and account moderation.
      await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT v."id" FROM "training_program_versions" v
        WHERE v."id" = ${versionId} AND v."program_id" = ${programId}
          AND v."status" = 'DRAFT'
          AND EXISTS (SELECT 1 FROM "training_programs" p
            WHERE p."id" = v."program_id" AND p."trainer_id" = ${trainerId}
              AND p."status" <> 'ARCHIVED')
        FOR UPDATE OF v
      `;
      if (rows.length !== 1) throw new DraftVersionStateChanged();
      const current = await tx.trainingProgramVersion.findUnique({
        where: { id: versionId },
        select: trainingProgramVersionSelect,
      });
      if (
        !current ||
        current.status !== 'DRAFT' ||
        draftContentRevision(current) !== input.expectedRevision
      )
        throw new DraftVersionStateChanged();

      // Validate every target and final duration before executing any mutation.
      const targets = new Set<string>();
      for (const change of input.changes) {
        const key =
          change.kind === 'metadata'
            ? 'metadata'
            : change.kind +
              ':' +
              (change.kind === 'workout'
                ? change.workoutId
                : change.kind === 'exercise'
                  ? change.exerciseId
                  : change.setId
              ).toLowerCase();
        if (targets.has(key))
          throw new BadRequestException('A draft target may be changed only once per batch');
        targets.add(key);
        if (change.kind === 'metadata') {
          if (
            typeof change.values.durationWeeks === 'number' &&
            current.workouts.some((row) =>
              isWorkoutOutsideDuration(row.weekNumber, change.values.durationWeeks!),
            )
          )
            throw new BadRequestException('A workout week cannot exceed the program duration');
          continue;
        }
        const workout = current.workouts.find((row) => row.id === change.workoutId);
        if (!workout) throw new DraftVersionStateChanged();
        if (change.kind === 'workout') continue;
        const exercise = workout.exercises.find((row) => row.id === change.exerciseId);
        if (
          !exercise ||
          (change.kind === 'set' && !exercise.sets.some((row) => row.id === change.setId))
        )
          throw new DraftVersionStateChanged();
      }
      const normalizeNotes = <T extends { notes?: string | null }>(values: T): T =>
        values.notes === undefined ? values : { ...values, notes: values.notes?.trim() || null };
      for (const change of input.changes) {
        switch (change.kind) {
          case 'metadata':
            await tx.trainingProgramVersion.update({
              where: { id: versionId },
              data: normalizeDraftVersionChanges(change.values),
            });
            break;
          case 'workout':
            await tx.trainingProgramWorkout.update({
              where: { id: change.workoutId, versionId },
              data: normalizeNotes(change.values),
            });
            break;
          case 'exercise':
            await tx.trainingProgramExercise.update({
              where: { id: change.exerciseId, workoutId: change.workoutId },
              data: normalizeNotes(change.values),
            });
            break;
          case 'set':
            await tx.trainingProgramSet.update({
              where: { id: change.setId, programExerciseId: change.exerciseId },
              data: normalizeNotes(change.values),
            });
            break;
        }
      }
      return tx.trainingProgramVersion.update({
        where: {
          id: versionId,
          programId,
          status: 'DRAFT',
          program: { trainerId, status: { not: 'ARCHIVED' } },
        },
        data: { updatedAt: new Date() },
        select: trainingProgramVersionSelect,
      });
    });
  }

  private async assertDraftDuration(
    tx: Prisma.TransactionClient,
    versionId: string,
    requestedWeeks: number,
  ): Promise<void> {
    // Serialize duration changes with publication and other draft edits.
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "training_program_versions"
      WHERE "id" = ${versionId}
      FOR UPDATE
    `;

    if (rows.length === 0) return;

    const latestWorkout = await tx.trainingProgramWorkout.findFirst({
      where: { versionId },
      orderBy: { weekNumber: 'desc' },
      select: { weekNumber: true },
    });

    if (latestWorkout && isWorkoutOutsideDuration(latestWorkout.weekNumber, requestedWeeks)) {
      throw new BadRequestException('A workout week cannot exceed the program duration');
    }
  }

  async createDraftFromLatestPublished(programId: string, trainerId: string) {
    try {
      return await this.cloneLatestPublished(programId, trainerId);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new DraftVersionCreationConflict();
      }
      throw error;
    }
  }

  private async cloneLatestPublished(programId: string, trainerId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);
      // Serialize cloning requests on the parent program row. The partial
      // unique DRAFT index remains a second line of defence, but concurrent
      // requests now observe the first committed draft instead of racing to
      // insert and exposing Prisma P2002 to one caller. Program archival also
      // updates this row, so it cannot commit after eligibility is checked.
      const programs = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "training_programs"
        WHERE "id" = ${programId}
          AND "trainer_id" = ${trainerId}
          AND "status" <> 'ARCHIVED'
        FOR UPDATE
      `;

      if (programs.length !== 1) {
        return null;
      }

      const existingDraft = await tx.trainingProgramVersion.findFirst({
        where: {
          programId,
          status: 'DRAFT',
        },
        select: { id: true },
      });

      if (existingDraft) {
        return null;
      }

      const source = await tx.trainingProgramVersion.findFirst({
        where: {
          programId,
          status: 'PUBLISHED',
        },
        orderBy: {
          version: 'desc',
        },
        select: trainingProgramVersionSelect,
      });

      if (!source) {
        return null;
      }

      return tx.trainingProgramVersion.create({
        data: {
          program: {
            connect: { id: programId },
          },

          version: source.version + 1,
          title: source.title,
          description: source.description,
          durationWeeks: source.durationWeeks,
          status: 'DRAFT',

          workouts: {
            create: source.workouts.map((workout) => ({
              weekNumber: workout.weekNumber,
              dayNumber: workout.dayNumber,
              title: workout.title,
              notes: workout.notes,

              exercises: {
                create: workout.exercises.map((exercise) => ({
                  exercise: {
                    connect: { id: exercise.exerciseId },
                  },

                  exerciseNameSnapshot: exercise.exerciseNameSnapshot,
                  exerciseTypeSnapshot: exercise.exerciseTypeSnapshot,

                  sortOrder: exercise.sortOrder,
                  notes: exercise.notes,

                  sets: {
                    create: exercise.sets.map((set) => ({
                      setNumber: set.setNumber,
                      setType: set.setType,

                      plannedReps: set.plannedReps,
                      plannedWeightKg: set.plannedWeightKg,
                      plannedDurationSeconds: set.plannedDurationSeconds,
                      plannedDistanceMeters: set.plannedDistanceMeters,

                      restSeconds: set.restSeconds,
                      targetRpe: set.targetRpe,
                      targetRir: set.targetRir,

                      notes: set.notes,
                    })),
                  },
                })),
              },
            })),
          },
        },
        select: trainingProgramVersionSelect,
      });
    });
  }

  async publishVersion(programId: string, versionId: string, trainerId: string) {
    return this.prisma
      .$transaction(async (tx) => {
        await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);

        // Every draft mutator writes to the version row, so this lock makes
        // the authoritative validation and publication atomic.
        const drafts = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "training_program_versions"
          WHERE "id" = ${versionId}
            AND "program_id" = ${programId}
            AND "status" = 'DRAFT'
            AND EXISTS (
              SELECT 1 FROM "training_programs"
              WHERE "id" = ${programId} AND "trainer_id" = ${trainerId}
            )
          FOR UPDATE
        `;

        if (drafts.length !== 1) {
          return null;
        }

        // Re-read the complete version AFTER acquiring the lock.
        const currentVersion = await tx.trainingProgramVersion.findUnique({
          where: { id: versionId },
          select: trainingProgramVersionSelect,
        });

        if (!currentVersion || currentVersion.status !== 'DRAFT') {
          return null;
        }

        assertPublishableVersion(currentVersion);

        // Draft editors also take the version row lock through their nested
        // writes. Once the draft is locked, its reference set cannot change.
        // Lock the referenced exercise rows as well: archival is a conflicting
        // UPDATE, so no exercise can become archived between this check and
        // the PUBLISHED transition.
        const exerciseIds = [
          ...new Set(
            currentVersion.workouts.flatMap((workout) =>
              workout.exercises.map((exercise) => exercise.exerciseId),
            ),
          ),
        ];

        const sourceExercises = await tx.$queryRaw<
          Array<{
            id: string;
            source: string;
            createdById: string | null;
            isArchived: boolean;
          }>
        >`
          SELECT
            "id",
            "source",
            "created_by_id" AS "createdById",
            "is_archived" AS "isArchived"
          FROM "exercises"
          WHERE "id" IN (${Prisma.join(exerciseIds)})
          ORDER BY "id"
          FOR SHARE
        `;

        const program = await tx.trainingProgram.findUnique({
          where: { id: programId },
          select: { trainerId: true },
        });

        if (
          !program ||
          sourceExercises.length !== exerciseIds.length ||
          sourceExercises.some(
            (exercise) =>
              exercise.isArchived ||
              (exercise.source !== 'GLOBAL' &&
                (exercise.source !== 'TRAINER_CUSTOM' ||
                  exercise.createdById !== program.trainerId)),
          )
        ) {
          throw new ProgramPublicationError('UNAVAILABLE_EXERCISES');
        }

        const published = await tx.trainingProgramVersion.updateMany({
          where: {
            id: versionId,
            programId,
            status: 'DRAFT',
          },
          data: {
            status: 'PUBLISHED',
            publishedAt: new Date(),
          },
        });

        if (published.count !== 1) {
          return null;
        }

        const programUpdate = await tx.trainingProgram.updateMany({
          where: {
            id: programId,
            trainerId,
            status: { not: 'ARCHIVED' },
          },
          data: {
            status: 'PUBLISHED',
          },
        });

        if (programUpdate.count !== 1) {
          throw new PublicationRolledBack();
        }

        return tx.trainingProgramVersion.findUnique({
          where: { id: versionId },
          select: trainingProgramVersionSelect,
        });
      })
      .catch((error: unknown) => {
        if (error instanceof PublicationRolledBack) {
          return null;
        }

        throw error;
      });
  }
}
