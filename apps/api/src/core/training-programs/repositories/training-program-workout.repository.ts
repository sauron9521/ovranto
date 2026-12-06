import { Inject, Injectable } from '@nestjs/common';
import {
  ACCOUNT_CAPABILITIES_READER,
  type TrainerCapabilityWriteCheck,
} from '#core/accounts/public-api';
import { PrismaService } from '#infra/database/index';
import { trainingProgramVersionSelect } from '../selects/training-program-version.select.js';

import type {
  CreateTrainingProgramWorkoutInput,
  DuplicateTrainingProgramWorkoutInput,
  UpdateTrainingProgramWorkoutInput,
} from '../types/training-program.types.js';

@Injectable()
export class TrainingProgramWorkoutRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_CAPABILITIES_READER)
    private readonly accountCapabilities: TrainerCapabilityWriteCheck,
  ) {}

  async createWorkout(
    programId: string,
    versionId: string,
    trainerId: string,
    input: CreateTrainingProgramWorkoutInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);
      return tx.trainingProgramVersion.update({
        where: {
          id: versionId,
          programId,
          status: 'DRAFT',
          program: { trainerId },
        },
        data: {
          updatedAt: new Date(),
          workouts: {
            create: input,
          },
        },
        select: trainingProgramVersionSelect,
      });
    });
  }

  async duplicateWorkout(
    programId: string,
    versionId: string,
    trainerId: string,
    workoutId: string,
    input: DuplicateTrainingProgramWorkoutInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // The capability lock serializes trainer writes and archive/moderation.
      // All draft mutators also lock the version row before nested writes.
      await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);
      const drafts = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT v."id"
        FROM "training_program_versions" v
        WHERE v."id" = ${versionId}
          AND v."program_id" = ${programId}
          AND v."status" = 'DRAFT'
          AND EXISTS (
            SELECT 1 FROM "training_programs" p
            WHERE p."id" = v."program_id"
              AND p."trainer_id" = ${trainerId}
              AND p."status" <> 'ARCHIVED'
          )
        FOR UPDATE OF v
      `;
      if (drafts.length !== 1) return null;

      const current = await tx.trainingProgramVersion.findUnique({
        where: { id: versionId },
        select: trainingProgramVersionSelect,
      });
      if (
        !current ||
        current.status !== 'DRAFT' ||
        (current.durationWeeks !== null && input.weekNumber > current.durationWeeks) ||
        current.workouts.some(
          (row) => row.weekNumber === input.weekNumber && row.dayNumber === input.dayNumber,
        )
      )
        return null;
      const source = current.workouts.find((row) => row.id === workoutId);
      if (!source) return null;

      // Copy the locked server snapshot, not client-supplied exercise/target data.
      // Prisma creates all fresh nested IDs in this transaction or rolls everything back.
      return tx.trainingProgramVersion.update({
        where: {
          id: versionId,
          programId,
          status: 'DRAFT',
          program: { trainerId, status: { not: 'ARCHIVED' } },
        },
        data: {
          updatedAt: new Date(),
          workouts: {
            create: {
              weekNumber: input.weekNumber,
              dayNumber: input.dayNumber,
              title: source.title,
              notes: source.notes,
              exercises: {
                create: source.exercises.map((exercise) => ({
                  exercise: { connect: { id: exercise.exerciseId } },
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
            },
          },
        },
        select: trainingProgramVersionSelect,
      });
    });
  }

  async updateWorkout(
    programId: string,
    versionId: string,
    trainerId: string,
    workoutId: string,
    input: UpdateTrainingProgramWorkoutInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);
      return tx.trainingProgramVersion.update({
        where: {
          id: versionId,
          programId,
          status: 'DRAFT',
          program: { trainerId },
        },
        data: {
          updatedAt: new Date(),
          workouts: {
            update: {
              where: { id: workoutId },
              data: input,
            },
          },
        },
        select: trainingProgramVersionSelect,
      });
    });
  }

  async deleteWorkout(programId: string, versionId: string, trainerId: string, workoutId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.accountCapabilities.assertTrainerCapabilityForWrite(tx, trainerId);
      return tx.trainingProgramVersion.update({
        where: {
          id: versionId,
          programId,
          status: 'DRAFT',
          program: { trainerId },
        },
        data: {
          updatedAt: new Date(),
          workouts: {
            delete: { id: workoutId },
          },
        },
        select: trainingProgramVersionSelect,
      });
    });
  }
}
