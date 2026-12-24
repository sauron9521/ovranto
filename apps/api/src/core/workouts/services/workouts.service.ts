import type { CreateWorkoutFromSharedTemplateInput } from '../dto/create-workout-from-shared-template.dto.js';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '#prisma/client';
import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import { canTransitionWorkout, workoutCompletionFailure } from '@ovranto/domain';
import { WORKOUT_EXERCISE_READER, type WorkoutExerciseReader } from '#core/exercises/public-api';
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import type { CreateWorkoutFromTemplateInput } from '../dto/create-workout-from-template.dto.js';
import { WorkoutCreationUniqueConflict } from '../application/workout-creation.js';
import { WorkoutCompletionStateChanged } from '../application/workout-completion.js';
import {
  normalizeWorkoutSetResult,
  SkippedSetPerformanceError,
  WorkoutSetStateChanged,
} from '../application/workout-set-result.js';
import { WorkoutStartStateChanged } from '../application/workout-start.js';
import { WorkoutsRepository } from '../repositories/workouts.repository.js';
import {
  assertWorkoutAthlete,
  ownedWorkoutReadWhere,
  validateWorkoutPagination,
} from '../policies/workout-access.policy.js';
import type {
  CreateWorkoutFromProgramInput,
  CreateWorkoutInput,
  UpdateWorkoutInput,
  UpdateWorkoutSetInput,
  WorkoutActor,
  WorkoutListQuery,
  WorkoutRecord,
} from '../types/workout.types.js';
import {
  EXERCISE_ACCESS_READER,
  type ExerciseAccessReader,
} from '#core/trainer-athlete-relationships/public-api';
import type { WorkoutExportQuery } from '../dto/workout.schemas.js';
import { buildWorkoutExport } from '../utils/workout-export.js';
import { workoutIdempotency } from '../utils/workout-idempotency.js';
import type { WorkoutIdempotency } from '../utils/workout-idempotency.js';

@Injectable()
export class WorkoutsService {
  constructor(
    private readonly workoutsRepository: WorkoutsRepository,
    @Inject(WORKOUT_EXERCISE_READER)
    private readonly workoutExerciseReader: WorkoutExerciseReader,
    @Inject(EXERCISE_ACCESS_READER)
    private readonly exerciseAccessReader: ExerciseAccessReader,
    @Inject(ACCOUNT_CAPABILITIES_READER)
    private readonly accountCapabilities: AccountCapabilitiesReader,
  ) {}

  // CREATE
  async create(actor: WorkoutActor, input: CreateWorkoutInput, idempotencyKey?: string) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));
    const idempotency = workoutIdempotency(idempotencyKey, 'manual', input);

    return this.createIdempotently(actor.id, idempotency, async () => {
      if (input.exercises.length === 0) {
        throw new BadRequestException('A workout must contain at least one exercise');
      }

      for (const exercise of input.exercises) {
        if (exercise.sets.length === 0) {
          throw new BadRequestException('Each workout exercise must contain at least one set');
        }
      }

      const exerciseIds = input.exercises.map((item) => item.exerciseId);

      const access = await this.exerciseAccessReader.getExerciseAccessContext(actor);

      const availableExercises = await this.workoutExerciseReader.findAvailableForWorkout(
        actor,
        exerciseIds,
        access,
      );

      const exerciseMap = new Map(availableExercises.map((exercise) => [exercise.id, exercise]));

      const data = {
        title: input.title.trim(),
        notes: input.notes ?? null,
        scheduledAt: input.scheduledAt ?? null,

        athlete: {
          connect: { id: actor.id },
        },

        createdBy: {
          connect: { id: actor.id },
        },

        exercises: {
          create: input.exercises.map((item, index) => {
            const exercise = exerciseMap.get(item.exerciseId);

            if (!exercise) {
              throw new BadRequestException('One or more exercises are not available');
            }

            return {
              exercise: {
                connect: { id: exercise.id },
              },

              exerciseNameSnapshot: exercise.name,
              exerciseTypeSnapshot: exercise.exerciseType,

              sortOrder: index,
              notes: item.notes ?? null,

              sets: {
                create: item.sets.map((set, setIndex) => ({
                  setNumber: setIndex + 1,
                  setType: set.setType ?? 'WORKING',

                  plannedReps: set.plannedReps ?? null,
                  plannedWeightKg: set.plannedWeightKg ?? null,
                  plannedDurationSeconds: set.plannedDurationSeconds ?? null,
                  plannedDistanceMeters: set.plannedDistanceMeters ?? null,

                  restSeconds: set.restSeconds ?? null,
                  targetRpe: set.targetRpe ?? null,
                  targetRir: set.targetRir ?? null,
                })),
              },
            };
          }),
        },
      } satisfies Prisma.WorkoutCreateInput;

      return this.workoutsRepository.create(
        {
          ...data,
          ...(idempotency
            ? {
                idempotencyKey: idempotency.key,
                idempotencyFingerprint: idempotency.fingerprint,
              }
            : {}),
        },
        actor.id,
        exerciseIds,
        async (tx) => {
          assertWorkoutAthlete(
            await this.accountCapabilities.getAccountCapabilitiesForWrite(tx, actor.id),
          );
        },
      );
    });
  }

  async createFromTemplate(
    actor: WorkoutActor,
    input: CreateWorkoutFromTemplateInput,
    idempotencyKey?: string,
  ) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));
    const idempotency = workoutIdempotency(idempotencyKey, 'from-template', input);
    if (!idempotency)
      throw new BadRequestException('Idempotency-Key is required for template application');
    return this.createIdempotently(actor.id, idempotency, () =>
      this.workoutsRepository.createFromTemplate({ ...input, athleteId: actor.id, idempotency }),
    );
  }

  async createFromSharedTemplate(
    actor: WorkoutActor,
    input: CreateWorkoutFromSharedTemplateInput,
    idempotencyKey?: string,
  ) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));
    const idempotency = workoutIdempotency(idempotencyKey, 'from-shared-template', input);
    if (!idempotency)
      throw new BadRequestException('Idempotency-Key is required for shared template application');
    return this.createIdempotently(actor.id, idempotency, () =>
      this.workoutsRepository.createFromSharedTemplate({
        ...input,
        athleteId: actor.id,
        idempotency,
      }),
    );
  }

  // CREATE WORKOUT FROM PROGRAM
  async createFromProgram(
    actor: WorkoutActor,
    input: CreateWorkoutFromProgramInput,
    idempotencyKey?: string,
  ) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));
    const idempotency = workoutIdempotency(idempotencyKey, 'from-program', input);

    return this.createIdempotently(actor.id, idempotency, async () => {
      const workout = await this.workoutsRepository.createFromProgram({
        athleteId: actor.id,
        assignmentId: input.assignmentId,
        programWorkoutId: input.programWorkoutId,
        scheduledAt: input.scheduledAt,
        ...(idempotency ? { idempotency } : {}),
      });

      if (!workout) {
        throw new NotFoundException('Active training program assignment or workout not found');
      }

      return workout;
    });
  }

  // FIND MANY
  async findMany(actor: WorkoutActor, query: WorkoutListQuery) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));
    validateWorkoutPagination(query);

    if (query.scheduledFrom && query.scheduledTo && query.scheduledFrom > query.scheduledTo) {
      throw new BadRequestException('scheduledFrom must not be later than scheduledTo');
    }

    // Date ordering is opt-in; default creation-time ordering is unchanged.
    if (query.sort === 'scheduledAtAsc' && (query.status !== 'PLANNED' || !query.scheduledFrom)) {
      throw new BadRequestException('scheduledAtAsc requires status=PLANNED and scheduledFrom');
    }

    if (query.sort === 'completedAtDesc' && query.status !== 'COMPLETED') {
      throw new BadRequestException('completedAtDesc requires status=COMPLETED');
    }

    const where: Prisma.WorkoutWhereInput = {
      ...ownedWorkoutReadWhere(actor.id),

      ...(query.status ? { status: query.status } : {}),

      ...(query.scheduledFrom || query.scheduledTo
        ? {
            scheduledAt: {
              ...(query.scheduledFrom ? { gte: query.scheduledFrom } : {}),
              ...(query.scheduledTo ? { lte: query.scheduledTo } : {}),
            },
          }
        : {}),
    };

    const params = {
      where,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      ...(query.sort === 'scheduledAtAsc'
        ? {
            orderBy: [
              { scheduledAt: 'asc' as const },
              { id: 'asc' as const },
            ] satisfies Prisma.WorkoutOrderByWithRelationInput[],
          }
        : query.sort === 'completedAtDesc'
          ? {
              orderBy: [
                { completedAt: { sort: 'desc' as const, nulls: 'last' as const } },
                { id: 'desc' as const },
              ] satisfies Prisma.WorkoutOrderByWithRelationInput[],
            }
          : {}),
    };

    return query.view === 'summary'
      ? this.workoutsRepository.findManySummary(params)
      : this.workoutsRepository.findMany(params);
  }

  // FIND ONE
  async findOne(id: string, actor: WorkoutActor) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));

    const workout = await this.workoutsRepository.findById(id, ownedWorkoutReadWhere(actor.id));

    if (!workout) {
      throw new NotFoundException('Workout not found');
    }

    return workout;
  }

  async exportCompleted(id: string, actor: WorkoutActor, { locale }: WorkoutExportQuery) {
    assertWorkoutAthlete(await this.accountCapabilities.getAccountCapabilities(actor.id));

    const workout = await this.workoutsRepository.findCompletedExport(id, actor.id);
    if (!workout) {
      throw new NotFoundException('Completed workout not found');
    }

    return buildWorkoutExport(workout, locale);
  }

  // UPDATE PLANNED WORKOUT
  async update(id: string, actor: WorkoutActor, input: UpdateWorkoutInput) {
    const workout = await this.findOne(id, actor);

    if (workout.status !== 'PLANNED') {
      throw new BadRequestException('Only planned workouts can be edited');
    }

    const data: Prisma.WorkoutUpdateInput = {};

    if (input.title !== undefined) {
      data.title = input.title.trim();
    }

    if (input.notes !== undefined) {
      data.notes = input.notes;
    }

    if (input.scheduledAt !== undefined) {
      data.scheduledAt = input.scheduledAt;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    return this.updateWithConflictHandling(
      {
        id,
        athleteId: actor.id,
        status: 'PLANNED',
      },
      data,
      actor.id,
    );
  }

  // START WORKOUT

  async start(id: string, actor: WorkoutActor) {
    const workout = await this.findOne(id, actor);

    if (!canTransitionWorkout(workout.status, 'IN_PROGRESS')) {
      throw new BadRequestException('Only planned workouts can be started');
    }

    try {
      const result = await this.workoutsRepository.startWorkout({
        id,
        athleteId: actor.id,
        startedAt: new Date(),
      });

      if (!result) {
        throw new ConflictException(
          'Workout or training program assignment state has changed. Reload and try again.',
        );
      }

      return result;
    } catch (error) {
      if (error instanceof WorkoutStartStateChanged) {
        throw new ConflictException(error.message);
      }

      throw error;
    }
  }

  // UPDATE SET RESULT
  async updateSet(
    workoutId: string,
    setId: string,
    actor: WorkoutActor,
    input: UpdateWorkoutSetInput,
  ) {
    const workout = await this.findOne(workoutId, actor);

    if (workout.status !== 'IN_PROGRESS') {
      throw new BadRequestException('Sets can only be updated during an active workout');
    }

    const set = workout.exercises
      .flatMap((exercise) => exercise.sets)
      .find((item) => item.id === setId);

    if (!set) {
      throw new NotFoundException('Workout set not found');
    }

    try {
      const data = normalizeWorkoutSetResult(input, new Date());
      const updatedSet = await this.workoutsRepository.updateSet(setId, data, {
        workoutId,
        athleteId: actor.id,
        expectedRevision: input.expectedRevision,
        authorize: async (tx) => {
          assertWorkoutAthlete(
            await this.accountCapabilities.getAccountCapabilitiesForWrite(tx, actor.id),
          );
        },
      });

      if (!updatedSet) {
        throw new ConflictException('Workout is no longer in progress. Reload and try again.');
      }

      return updatedSet;
    } catch (error) {
      if (error instanceof SkippedSetPerformanceError) {
        throw new BadRequestException(error.message);
      }
      if (error instanceof WorkoutSetStateChanged) {
        throw new ConflictException(error.message);
      }

      throw error;
    }
  }

  // COMPLETE WORKOUT

  async complete(id: string, actor: WorkoutActor) {
    const workout = await this.findOne(id, actor);

    if (!canTransitionWorkout(workout.status, 'COMPLETED')) {
      throw new BadRequestException('Only in-progress workouts can be completed');
    }

    const sets = workout.exercises.flatMap((exercise) => exercise.sets);
    const failure = workoutCompletionFailure(sets);

    if (failure === 'UNPROCESSED_SETS') {
      throw new BadRequestException('All workout sets must be completed or skipped');
    }

    if (failure === 'NO_COMPLETED_SET') {
      throw new BadRequestException('At least one set must be completed');
    }

    try {
      // Atomic validation and completion under a row lock.
      const result = await this.workoutsRepository.completeWorkout({
        id,
        athleteId: actor.id,
        completedAt: new Date(),
      });

      switch (result.status) {
        case 'COMPLETED':
          return result.workout;

        case 'NOT_IN_PROGRESS':
          throw new ConflictException('Workout state has changed. Reload and try again.');

        case 'INVALID_SETS':
          throw new ConflictException('Workout sets have changed. Reload and try again.');
      }
    } catch (error) {
      if (error instanceof WorkoutCompletionStateChanged) {
        throw new ConflictException(error.message);
      }

      throw error;
    }
  }

  // CANCEL WORKOUT
  async cancel(id: string, actor: WorkoutActor) {
    const workout = await this.findOne(id, actor);

    if (!canTransitionWorkout(workout.status, 'CANCELLED')) {
      throw new BadRequestException('This workout cannot be cancelled');
    }

    return this.updateWithConflictHandling(
      {
        id,
        athleteId: actor.id,
        status: workout.status,
      },
      {
        status: 'CANCELLED',
      },
      actor.id,
    );
  }

  // HELPERS
  private async findIdempotentReplay(
    athleteId: string,
    idempotency: WorkoutIdempotency,
  ): Promise<WorkoutRecord | null> {
    const original = await this.workoutsRepository.findByIdempotencyKey(athleteId, idempotency.key);

    if (!original) return null;

    if (original.idempotencyFingerprint !== idempotency.fingerprint) {
      throw new ConflictException(
        'Idempotency-Key was already used for a different workout request.',
      );
    }

    // Return the current representation of the original workout. Clients
    // can resume it even if its status changed since initial creation.
    return this.workoutsRepository.findById(original.id, ownedWorkoutReadWhere(athleteId));
  }

  private async createIdempotently(
    athleteId: string,
    idempotency: WorkoutIdempotency | undefined,
    create: () => Promise<WorkoutRecord>,
  ): Promise<WorkoutRecord> {
    if (!idempotency) return create();

    const replay = await this.findIdempotentReplay(athleteId, idempotency);
    if (replay) return replay;

    try {
      return await create();
    } catch (error) {
      // A second concurrent request can win the UNIQUE race. After the
      // failed insert/transaction rolled back, fetch the committed winner.
      if (error instanceof WorkoutCreationUniqueConflict) {
        const winner = await this.findIdempotentReplay(athleteId, idempotency);
        if (winner) return winner;
        // A unique violation without a matching committed winner remains an error.
        throw error.original;
      }
      throw error;
    }
  }

  private async updateWithConflictHandling(
    where: Prisma.WorkoutWhereUniqueInput,
    data: Prisma.WorkoutUpdateInput,
    athleteId: string,
  ) {
    try {
      return await this.workoutsRepository.update(where, data, async (tx) => {
        assertWorkoutAthlete(
          await this.accountCapabilities.getAccountCapabilitiesForWrite(tx, athleteId),
        );
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2025')) {
        throw new ConflictException('Workout state has changed. Reload and try again.');
      }

      throw error;
    }
  }
}
