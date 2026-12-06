import type { CreateWorkoutFromSharedTemplateInput } from '../dto/create-workout-from-shared-template.dto.js';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';

import { Prisma } from '#prisma/client';
import { PrismaService } from '#infra/database/index';
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import {
  readOwnedTemplateForWorkout,
  readReceivedTemplate,
} from '#core/workout-templates/public-api';
import type { CreateWorkoutFromTemplateInput } from '../dto/create-workout-from-template.dto.js';
import type { WorkoutIdempotency } from '../utils/workout-idempotency.js';
import { assertWorkoutAthlete, ownedWorkoutReadWhere } from '../policies/workout-access.policy.js';
import {
  buildExerciseVisibilityWhere,
  workoutExerciseReferenceSelect,
} from '#core/exercises/public-api';
import { workoutSelect } from '../selects/workout.select.js';
import { lockActiveTrainerRelationships, lockExerciseReferences } from './workout-locks.js';

/** Transactional workout creation, including program snapshots and access checks. */
@Injectable()
export class WorkoutCreationRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_CAPABILITIES_READER)
    private readonly accountCapabilities: AccountCapabilitiesReader,
  ) {}

  // CREATE
  /**
   * Serialize manual workout creation with trainer-athlete termination.
   * Both operations use the same relationship row lock. Recheck access after
   * acquiring it, then insert before releasing the lock at commit.
   */
  async create(
    data: Prisma.WorkoutCreateInput,
    athleteId: string,
    exerciseIds: string[],
    authorize: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Lock the current actor before exercise rows: exercise management
      // follows User -> Exercise order, so reversing it can deadlock against
      // a concurrent archive of the athlete's own exercise.
      await authorize(tx);

      const uniqueIds = [...new Set(exerciseIds)];

      // Lock exercise rows BEFORE relationship rows (the same order as
      // startWorkout). Archiving updates these rows and cannot commit between
      // this authorization check and the final workout insert.
      const lockedExercises = await lockExerciseReferences(tx, uniqueIds);
      if (
        lockedExercises.length !== uniqueIds.length ||
        lockedExercises.some((exercise) => exercise.isArchived)
      ) {
        throw new BadRequestException('One or more exercises are not available');
      }

      const trainerIds = [
        ...new Set(
          lockedExercises
            .filter((exercise) => exercise.source === 'TRAINER_CUSTOM')
            .map((exercise) => exercise.createdById)
            .filter((id): id is string => id !== null),
        ),
      ];

      // Serialize with relationship termination using the same lock order as
      // planned workout starts: exercise -> relationship -> assignment.
      const activeRelationships = await lockActiveTrainerRelationships(tx, athleteId, trainerIds);

      // Never trust the earlier service-side availability check: it may
      // have run before a concurrent termination. Validate inside this
      // transaction after the relationship locks have been acquired.
      const accessible = await tx.exercise.findMany({
        where: {
          AND: [
            { id: { in: uniqueIds } },
            buildExerciseVisibilityWhere(
              { id: athleteId, role: 'ATHLETE' },
              {
                activeTrainerIds: activeRelationships.map((r) => r.trainerId),
                activeAthleteIds: [],
              },
            ),
            { isArchived: false },
          ],
        },
        select: workoutExerciseReferenceSelect,
      });

      if (accessible.length !== uniqueIds.length) {
        throw new BadRequestException('One or more exercises are not available');
      }

      // The actor's User/Profile locks acquired before exercise access
      // validation remain held through the INSERT and transaction commit.
      return tx.workout.create({ data, select: workoutSelect });
    });
  }

  async createFromTemplate(
    input: CreateWorkoutFromTemplateInput & { athleteId: string; idempotency: WorkoutIdempotency },
  ) {
    return this.prisma.$transaction(async (tx) => {
      assertWorkoutAthlete(
        await this.accountCapabilities.getAccountCapabilitiesForWrite(tx, input.athleteId),
      );
      // A concurrent keyed request may have committed while this request waited
      // for the owner lock. Reconcile BEFORE checking mutable source state.
      const replay = await tx.workout.findFirst({
        where: { ...ownedWorkoutReadWhere(input.athleteId), idempotencyKey: input.idempotency.key },
        select: { id: true, idempotencyFingerprint: true },
      });
      if (replay) {
        if (replay.idempotencyFingerprint !== input.idempotency.fingerprint)
          throw new ConflictException(
            'Idempotency-Key was already used for a different workout request.',
          );
        return tx.workout.findFirstOrThrow({
          where: { ...ownedWorkoutReadWhere(input.athleteId), id: replay.id },
          select: workoutSelect,
        });
      }
      const template = await readOwnedTemplateForWorkout(
        tx,
        input.athleteId,
        input.templateId,
        input.expectedRevision,
      );
      if (
        template.exercises.length === 0 ||
        template.exercises.length > 40 ||
        template.exercises.some((ex) => ex.sets.length === 0 || ex.sets.length > 50) ||
        template.exercises.reduce((sum, ex) => sum + ex.sets.length, 0) > 200
      )
        throw new BadRequestException(
          'Template must contain exercises with sets within supported limits',
        );
      const ids = [...new Set(template.exercises.map((ex) => ex.exerciseId))];
      const locked = await lockExerciseReferences(tx, ids);
      if (locked.length !== ids.length || locked.some((ex) => ex.isArchived))
        throw new BadRequestException('One or more exercises are not available');
      const available = await tx.exercise.findMany({
        where: {
          AND: [
            { id: { in: ids }, isArchived: false },
            buildExerciseVisibilityWhere(
              { id: input.athleteId, role: 'ATHLETE' },
              { activeTrainerIds: [], activeAthleteIds: [] },
            ),
          ],
        },
        select: workoutExerciseReferenceSelect,
      });
      if (available.length !== ids.length)
        throw new BadRequestException('One or more exercises are not available');
      // Copy saved snapshots rather than resolving names from the current catalog.
      // No source FK, child IDs, actual performance, or program linkage is copied.
      return tx.workout.create({
        data: {
          title: template.title,
          notes: template.notes,
          scheduledAt: input.scheduledAt ?? null,
          idempotencyKey: input.idempotency.key,
          idempotencyFingerprint: input.idempotency.fingerprint,
          athlete: { connect: { id: input.athleteId } },
          createdBy: { connect: { id: input.athleteId } },
          exercises: {
            create: template.exercises.map(({ id: _id, exerciseId, sets, ...exercise }) => ({
              ...exercise,
              exercise: { connect: { id: exerciseId } },
              sets: { create: sets.map(({ id: _setId, ...set }) => set) },
            })),
          },
        },
        select: workoutSelect,
      });
    });
  }

  async createFromSharedTemplate(
    input: CreateWorkoutFromSharedTemplateInput & {
      athleteId: string;
      idempotency: WorkoutIdempotency;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Account lock is shared with manual creation and the recipient's own
      // mutations. Other participant locks in the source reader are skip-locked.
      assertWorkoutAthlete(
        await this.accountCapabilities.getAccountCapabilitiesForWrite(tx, input.athleteId),
      );
      const replay = await tx.workout.findFirst({
        where: { ...ownedWorkoutReadWhere(input.athleteId), idempotencyKey: input.idempotency.key },
        select: { id: true, idempotencyFingerprint: true },
      });
      if (replay) {
        if (replay.idempotencyFingerprint !== input.idempotency.fingerprint)
          throw new ConflictException(
            'Idempotency-Key was already used for a different workout request.',
          );
        return tx.workout.findFirstOrThrow({
          where: { ...ownedWorkoutReadWhere(input.athleteId), id: replay.id },
          select: workoutSelect,
        });
      }
      const { receipt, template } = await readReceivedTemplate(
        tx,
        this.accountCapabilities,
        input.athleteId,
        input.shareId,
        input.expectedRevision,
      );
      const workout = await tx.workout.create({
        data: {
          title: template.title,
          notes: template.notes,
          scheduledAt: input.scheduledAt ?? null,
          idempotencyKey: input.idempotency.key,
          idempotencyFingerprint: input.idempotency.fingerprint,
          athlete: { connect: { id: input.athleteId } },
          createdBy: { connect: { id: input.athleteId } },
          exercises: {
            create: template.exercises.map(({ id: _id, exerciseId, sets, ...exercise }) => ({
              ...exercise,
              exercise: { connect: { id: exerciseId } },
              sets: { create: sets.map(({ id: _setId, ...set }) => set) },
            })),
          },
        },
        select: workoutSelect,
      });
      await tx.workoutTemplateApplication.create({
        data: { workoutId: workout.id, shareId: receipt.id },
      });
      return workout;
    });
  }

  async createFromProgram(input: {
    athleteId: string;
    assignmentId: string;
    programWorkoutId: string;
    scheduledAt?: Date | null;
    idempotency?: { key: string; fingerprint: string };
  }) {
    return this.prisma.$transaction(async (tx) => {
      // The published workout is immutable to ordinary clients, but load its
      // exercise references before taking locks so the lock order matches
      // manual creation and planned starts: exercises -> relationship -> assignment.
      const reference = await tx.trainingProgramAssignment.findFirst({
        where: {
          id: input.assignmentId,
          athleteId: input.athleteId,
          status: 'ACTIVE',
          version: { is: { status: 'PUBLISHED' } },
        },
        select: {
          version: {
            select: {
              workouts: {
                where: { id: input.programWorkoutId },
                select: { exercises: { select: { exerciseId: true } } },
              },
            },
          },
        },
      });

      const candidateWorkout = reference?.version.workouts[0];
      if (!candidateWorkout) return null;

      const referenceIds = [
        ...new Set(candidateWorkout.exercises.map((exercise) => exercise.exerciseId)),
      ];
      const lockedExercises = await lockExerciseReferences(tx, referenceIds);
      if (
        lockedExercises.length !== referenceIds.length ||
        lockedExercises.some((exercise) => exercise.isArchived)
      )
        return null;

      // Check the current relationship AFTER securing the exercise rows,
      // before locking the assignment. Termination must wait at this boundary.
      const activeRelationships = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT relationship."id"
        FROM "trainer_athletes" AS relationship
        INNER JOIN "training_program_assignments" AS assignment
          ON assignment."trainer_athlete_id" = relationship."id"
        WHERE assignment."id" = ${input.assignmentId}
          AND assignment."athlete_id" = ${input.athleteId}
          AND relationship."status" = 'ACTIVE'
        FOR SHARE OF relationship
      `;
      if (activeRelationships.length !== 1) return null;

      // Serialize workout creation with assignment completion.
      const assignments = await tx.$queryRaw<Array<{ id: string }>>`
  SELECT "id"
  FROM "training_program_assignments"
  WHERE
    "id" = ${input.assignmentId}
    AND "athlete_id" = ${input.athleteId}
    AND "status" = 'ACTIVE'
  FOR UPDATE
`;

      if (assignments.length !== 1) {
        return null;
      }
      const assignment = await tx.trainingProgramAssignment.findFirst({
        where: {
          id: input.assignmentId,
          athleteId: input.athleteId,
          status: 'ACTIVE',
          trainerAthlete: {
            is: {
              status: 'ACTIVE',
            },
          },
          version: {
            is: {
              status: 'PUBLISHED',
            },
          },
        },
        select: {
          id: true,
          version: {
            select: {
              workouts: {
                where: {
                  id: input.programWorkoutId,
                },
                select: {
                  id: true,
                  title: true,
                  notes: true,
                  exercises: {
                    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                    select: {
                      exerciseId: true,
                      exerciseNameSnapshot: true,
                      exerciseTypeSnapshot: true,
                      sortOrder: true,
                      notes: true,
                      sets: {
                        orderBy: { setNumber: 'asc' },
                        select: {
                          setNumber: true,
                          setType: true,
                          plannedReps: true,
                          plannedWeightKg: true,
                          plannedDurationSeconds: true,
                          plannedDistanceMeters: true,
                          restSeconds: true,
                          targetRpe: true,
                          targetRir: true,
                          notes: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      const programWorkout = assignment?.version.workouts[0];

      if (!assignment || !programWorkout) {
        return null;
      }

      // Defensive consistency check: a concurrent change to the program
      // workout cannot introduce an exercise absent from our locked set.
      const currentIds = [
        ...new Set(programWorkout.exercises.map((exercise) => exercise.exerciseId)),
      ];
      if (
        currentIds.length !== referenceIds.length ||
        currentIds.some((id) => !referenceIds.includes(id))
      )
        return null;

      // Existing exercise/relationship/assignment locks precede the actor
      // check. Never wait for an actor lock in the opposite order to manual
      // creation or moderation. All locks remain held through the insert.
      assertWorkoutAthlete(
        await this.accountCapabilities.getAccountCapabilitiesForWrite(
          tx,
          input.athleteId,
          'skip-locked',
        ),
      );

      return tx.workout.create({
        data: {
          title: programWorkout.title,
          notes: programWorkout.notes,
          scheduledAt: input.scheduledAt ?? null,
          ...(input.idempotency
            ? {
                idempotencyKey: input.idempotency.key,
                idempotencyFingerprint: input.idempotency.fingerprint,
              }
            : {}),

          athlete: {
            connect: { id: input.athleteId },
          },
          createdBy: {
            connect: { id: input.athleteId },
          },
          programAssignment: {
            connect: { id: assignment.id },
          },
          programWorkout: {
            connect: { id: programWorkout.id },
          },

          exercises: {
            create: programWorkout.exercises.map((exercise) => ({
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
        },
        select: workoutSelect,
      });
    });
  }
}
