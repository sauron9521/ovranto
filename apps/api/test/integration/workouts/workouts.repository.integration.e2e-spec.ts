import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useTestDatabase } from '../../utility/test-db-helper.js';

import { TrainingProgramsModule } from '../../../src/core/training-programs/training-programs.module.js';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { WorkoutsModule } from '../../../src/core/workouts/workouts.module.js';
import { WorkoutStartStateChanged } from '../../../src/core/workouts/application/workout-start.js';
import { WorkoutsService } from '../../../src/core/workouts/services/workouts.service.js';
import { WorkoutsRepository } from '../../../src/core/workouts/repositories/workouts.repository.js';
import { TrainingProgramAssignmentRepository } from '../../../src/core/training-programs/repositories/training-program-assignment.repository.js';

describe('WorkoutsRepository.createFromProgram integration (e2e)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let repository: WorkoutsRepository;
  let assignmentRepository: TrainingProgramAssignmentRepository;

  const cleanup = {
    userIds: [] as string[],
    exerciseIds: [] as string[],
    trainerAthleteIds: [] as string[],
    programIds: [] as string[],
    assignmentIds: [] as string[],
  };

  async function createFixture() {
    const suffix = randomUUID();

    const trainer = await prisma.user.create({
      data: {
        email: `workout-program-trainer-${suffix}@example.com`,
        passwordHash: 'test-password-hash',
        role: 'TRAINER',
      },
      select: { id: true },
    });

    cleanup.userIds.push(trainer.id);

    const athlete = await prisma.user.create({
      data: {
        email: `workout-program-athlete-${suffix}@example.com`,
        passwordHash: 'test-password-hash',
        role: 'ATHLETE',
      },
      select: { id: true },
    });

    cleanup.userIds.push(athlete.id);

    const trainerAthlete = await prisma.trainerAthleteRelationship.create({
      data: {
        trainerId: trainer.id,
        athleteId: athlete.id,
        initiatedById: trainer.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    });

    cleanup.trainerAthleteIds.push(trainerAthlete.id);

    const program = await prisma.trainingProgram.create({
      data: {
        trainerId: trainer.id,
        status: 'PUBLISHED',
      },
      select: { id: true },
    });

    cleanup.programIds.push(program.id);

    const version = await prisma.trainingProgramVersion.create({
      data: {
        programId: program.id,
        version: 1,
        title: 'Integration Test Program',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
      select: { id: true },
    });

    // A second version is used to verify that a workout
    // from a different version cannot be assigned.
    const anotherVersion = await prisma.trainingProgramVersion.create({
      data: {
        programId: program.id,
        version: 2,
        title: 'Another Program Version',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
      select: { id: true },
    });

    const exercise = await prisma.exercise.create({
      data: {
        name: 'Integration Test Bench Press',
        source: 'GLOBAL',
        exerciseType: 'STRENGTH',
      },
      select: { id: true },
    });

    cleanup.exerciseIds.push(exercise.id);

    const programWorkout = await prisma.trainingProgramWorkout.create({
      data: {
        versionId: version.id,
        weekNumber: 1,
        dayNumber: 1,
        title: 'Upper Body',
        notes: 'Integration test workout',
      },
      select: { id: true },
    });

    const anotherProgramWorkout = await prisma.trainingProgramWorkout.create({
      data: {
        versionId: anotherVersion.id,
        weekNumber: 1,
        dayNumber: 1,
        title: 'Another Upper Body',
      },
      select: { id: true },
    });

    const programExercise = await prisma.trainingProgramExercise.create({
      data: {
        workoutId: programWorkout.id,
        exerciseId: exercise.id,
        exerciseNameSnapshot: 'Bench Press Snapshot',
        exerciseTypeSnapshot: 'STRENGTH',
        sortOrder: 0,
        notes: 'Exercise notes',
      },
      select: { id: true },
    });

    await prisma.trainingProgramSet.create({
      data: {
        programExerciseId: programExercise.id,
        setNumber: 1,
        setType: 'WORKING',
        plannedReps: 10,
        plannedWeightKg: 60,
        restSeconds: 90,
        targetRpe: 8,
        targetRir: 2,
        notes: 'Set notes',
      },
    });

    const assignment = await prisma.trainingProgramAssignment.create({
      data: {
        versionId: version.id,
        trainerAthleteId: trainerAthlete.id,
        athleteId: athlete.id,
        assignedById: trainer.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    });

    cleanup.assignmentIds.push(assignment.id);

    return {
      trainerId: trainer.id,
      trainerAthleteId: trainerAthlete.id,
      athleteId: athlete.id,
      assignmentId: assignment.id,
      programWorkoutId: programWorkout.id,
      anotherProgramWorkoutId: anotherProgramWorkout.id,
      exerciseId: exercise.id,
    };
  }

  beforeAll(async () => {
    useTestDatabase();

    const moduleRef = await Test.createTestingModule({
      imports: [
        await ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        WorkoutsModule,
        TrainingProgramsModule,
      ],
    }).compile();

    app = moduleRef.createNestApplication();

    await app.init();

    prisma = app.get(PrismaService);
    repository = app.get(WorkoutsRepository);
    assignmentRepository = app.get(TrainingProgramAssignmentRepository);
  }, 20_000);

  afterAll(async () => {
    try {
      if (!prisma) return;

      // Manual planned workouts are not linked to a program assignment.
      if (cleanup.userIds.length > 0) {
        await prisma.workout.deleteMany({
          where: { athleteId: { in: cleanup.userIds } },
        });
      }

      if (cleanup.assignmentIds.length > 0) {
        await prisma.workout.deleteMany({
          where: {
            programAssignmentId: {
              in: cleanup.assignmentIds,
            },
          },
        });

        await prisma.trainingProgramAssignment.deleteMany({
          where: {
            id: { in: cleanup.assignmentIds },
          },
        });
      }

      if (cleanup.programIds.length > 0) {
        await prisma.trainingProgramVersion.deleteMany({
          where: {
            programId: { in: cleanup.programIds },
          },
        });

        await prisma.trainingProgram.deleteMany({
          where: {
            id: { in: cleanup.programIds },
          },
        });
      }

      if (cleanup.trainerAthleteIds.length > 0) {
        await prisma.trainerAthleteRelationship.deleteMany({
          where: {
            id: { in: cleanup.trainerAthleteIds },
          },
        });
      }

      if (cleanup.exerciseIds.length > 0) {
        await prisma.exercise.deleteMany({
          where: {
            id: { in: cleanup.exerciseIds },
          },
        });
      }

      if (cleanup.userIds.length > 0) {
        await prisma.user.deleteMany({
          where: {
            id: { in: cleanup.userIds },
          },
        });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it.each(['create', 'start', 'complete'] as const)(
    'denies stale Athlete %s after Admin promotion at the write boundary',
    async (operation) => {
      const fixture = await createFixture();
      const service = app!.get(WorkoutsService);
      const actor = { id: fixture.athleteId, role: 'ATHLETE' as const };
      const input = {
        assignmentId: fixture.assignmentId,
        programWorkoutId: fixture.programWorkoutId,
      };
      const workout =
        operation === 'create'
          ? null
          : await repository.createFromProgram({ athleteId: actor.id, ...input });
      if (operation === 'complete') {
        await repository.startWorkout({
          id: workout!.id,
          athleteId: actor.id,
          startedAt: new Date(),
        });
        await prisma.workoutSet.updateMany({
          where: { workoutExercise: { workoutId: workout!.id } },
          data: { status: 'COMPLETED', actualReps: 8, completedAt: new Date() },
        });
      }
      const assignmentBefore = await prisma.trainingProgramAssignment.findUniqueOrThrow({
        where: { id: fixture.assignmentId },
      });
      const workoutBefore = workout
        ? await prisma.workout.findUniqueOrThrow({ where: { id: workout.id } })
        : null;
      const promote = async () =>
        prisma.user.update({ where: { id: actor.id }, data: { role: 'ADMIN' } });
      const create = repository.createFromProgram.bind(repository);
      const start = repository.startWorkout.bind(repository);
      const complete = repository.completeWorkout.bind(repository);
      const spy =
        operation === 'create'
          ? vi.spyOn(repository, 'createFromProgram').mockImplementationOnce(async (command) => {
              await promote();
              return create(command);
            })
          : operation === 'start'
            ? vi.spyOn(repository, 'startWorkout').mockImplementationOnce(async (command) => {
                await promote();
                return start(command);
              })
            : vi.spyOn(repository, 'completeWorkout').mockImplementationOnce(async (command) => {
                await promote();
                return complete(command);
              });
      try {
        const result =
          operation === 'create'
            ? service.createFromProgram(actor, input)
            : operation === 'start'
              ? service.start(workout!.id, actor)
              : service.complete(workout!.id, actor);
        await expect(result).rejects.toBeInstanceOf(ForbiddenException);
        expect(spy).toHaveBeenCalledOnce();
        expect(
          await prisma.trainingProgramAssignment.findUniqueOrThrow({
            where: { id: fixture.assignmentId },
          }),
        ).toEqual(assignmentBefore);
        if (workoutBefore) {
          expect(await prisma.workout.findUniqueOrThrow({ where: { id: workout!.id } })).toEqual(
            workoutBefore,
          );
        } else {
          expect(await prisma.workout.count({ where: { athleteId: actor.id } })).toBe(0);
        }
      } finally {
        spy.mockRestore();
        await prisma.user.update({ where: { id: actor.id }, data: { role: 'ATHLETE' } });
      }
    },
  );

  it.each(['create', 'start'] as const)(
    'fails closed for resource-first %s without waiting on a concurrent owner suspension',
    async (operation) => {
      const fixture = await createFixture();
      const input = {
        athleteId: fixture.athleteId,
        assignmentId: fixture.assignmentId,
        programWorkoutId: fixture.programWorkoutId,
      };
      const workout = operation === 'start' ? await repository.createFromProgram(input) : null;
      await prisma.$transaction(
        async (tx) => {
          await tx.user.update({ where: { id: fixture.athleteId }, data: { status: 'SUSPENDED' } });
          const result =
            operation === 'create'
              ? repository.createFromProgram(input)
              : repository.startWorkout({
                  id: workout!.id,
                  athleteId: fixture.athleteId,
                  startedAt: new Date(),
                });
          await expect(result).rejects.toBeInstanceOf(NotFoundException);
          expect(
            await tx.trainingProgramAssignment.findUniqueOrThrow({
              where: { id: fixture.assignmentId },
              select: { startedAt: true },
            }),
          ).toEqual({ startedAt: null });
          expect(await tx.workout.count({ where: { athleteId: fixture.athleteId } })).toBe(
            workout ? 1 : 0,
          );
          if (workout)
            expect(await tx.workout.findUniqueOrThrow({ where: { id: workout.id } })).toMatchObject(
              { status: 'PLANNED', startedAt: null },
            );
        },
        { timeout: 10_000 },
      );
    },
  );

  it('aggregates created and completed workouts independently, excluding deleted athletes', async () => {
    const from = new Date('2003-01-01T12:00:00.000Z');
    const end = new Date('2003-01-31T12:00:00.000Z');
    const athlete = await prisma.user.create({
      data: { email: randomUUID() + '@metrics.example.test', passwordHash: 'fixture' },
    });
    const deleted = await prisma.user.create({
      data: {
        email: randomUUID() + '@metrics.example.test',
        passwordHash: 'fixture',
        deletedAt: end,
      },
    });
    cleanup.userIds.push(athlete.id, deleted.id);
    const read = () => prisma.$transaction((tx) => repository.readAdminWorkoutMetrics(tx, end));
    const before = await read();
    const base = { athleteId: athlete.id, createdById: athlete.id, title: 'Metrics fixture' };
    await prisma.workout.createMany({
      data: [
        { ...base, createdAt: from, status: 'PLANNED' },
        {
          ...base,
          createdAt: new Date(end.getTime() - 1),
          status: 'COMPLETED',
          completedAt: new Date(end.getTime() - 1),
        },
        {
          ...base,
          createdAt: new Date(from.getTime() - 1),
          status: 'COMPLETED',
          completedAt: from,
        },
        { ...base, createdAt: end, status: 'PLANNED' },
        { ...base, createdAt: new Date(from.getTime() - 1), status: 'COMPLETED', completedAt: end },
        { ...base, athleteId: deleted.id, createdAt: from, status: 'COMPLETED', completedAt: from },
      ],
    });
    expect(await read()).toEqual({
      window: { from: from.toISOString(), toExclusive: end.toISOString() },
      created: {
        ...before.created,
        total: before.created.total + 2,
        planned: before.created.planned + 1,
        completed: before.created.completed + 1,
      },
      completedDuringWindow: before.completedDuringWindow + 2,
      workoutParticipants: {
        last24Hours: before.workoutParticipants.last24Hours + 1,
        last7Days: before.workoutParticipants.last7Days + 1,
        last30Days: before.workoutParticipants.last30Days + 1,
      },
    });
  });

  it('counts distinct workout participants across nested rolling windows', async () => {
    const end = new Date('2004-03-31T12:00:00.000Z');
    const day = new Date('2004-03-30T12:00:00.000Z');
    const week = new Date('2004-03-24T12:00:00.000Z');
    const month = new Date('2004-03-01T12:00:00.000Z');
    const seed = async (deletedAt: Date | null = null) => {
      const user = await prisma.user.create({
        data: {
          email: randomUUID() + '@activity.example.test',
          passwordHash: 'fixture',
          deletedAt,
        },
      });
      cleanup.userIds.push(user.id);
      return user.id;
    };
    const [daily, weekly, monthly, older, future, unfinished, deleted] = await Promise.all([
      seed(),
      seed(),
      seed(),
      seed(),
      seed(),
      seed(),
      seed(end),
    ]);
    const read = () => prisma.$transaction((tx) => repository.readAdminWorkoutMetrics(tx, end));
    const before = await read();
    const workout = (id: string, completedAt: Date) => ({
      athleteId: id,
      createdById: id,
      title: 'Activity fixture',
      status: 'COMPLETED' as const,
      completedAt,
      createdAt: new Date('2004-02-01T00:00:00.000Z'),
    });
    await prisma.workout.createMany({
      data: [
        workout(daily, day),
        workout(daily, new Date(end.getTime() - 1)),
        workout(weekly, week),
        workout(monthly, month),
        workout(older, new Date(month.getTime() - 1)),
        workout(future, end),
        { ...workout(unfinished, day), status: 'CANCELLED' },
        workout(deleted, day),
      ],
    });
    const result = await read();
    expect(result.completedDuringWindow).toBe(before.completedDuringWindow + 4);
    expect(result.workoutParticipants).toEqual({
      last24Hours: before.workoutParticipants.last24Hours + 1,
      last7Days: before.workoutParticipants.last7Days + 2,
      last30Days: before.workoutParticipants.last30Days + 3,
    });
  });

  it('creates a workout with exercises and planned sets from an active program', async () => {
    const fixture = await createFixture();

    const scheduledAt = new Date('2030-01-15T10:00:00.000Z');

    const result = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
      scheduledAt,
    });

    expect(result).not.toBeNull();

    expect(result).toMatchObject({
      title: 'Upper Body',
      notes: 'Integration test workout',
      athleteId: fixture.athleteId,
      createdById: fixture.athleteId,
      status: 'PLANNED',
      scheduledAt,
      programAssignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
      exercises: [
        {
          exerciseId: fixture.exerciseId,
          exerciseNameSnapshot: 'Bench Press Snapshot',
          exerciseTypeSnapshot: 'STRENGTH',
          sortOrder: 0,
          notes: 'Exercise notes',
          sets: [
            {
              setNumber: 1,
              setType: 'WORKING',
              status: 'PENDING',
              plannedReps: 10,
              restSeconds: 90,
              targetRir: 2,
              actualReps: null,
              completedAt: null,
            },
          ],
        },
      ],
    });

    expect(result!.exercises[0]!.sets[0]!.plannedWeightKg!.toString()).toBe('60');

    expect(result!.exercises[0]!.sets[0]!.targetRpe!.toString()).toBe('8');
  });

  it('returns null when the assignment is not active', async () => {
    const fixture = await createFixture();

    await prisma.trainingProgramAssignment.update({
      where: { id: fixture.assignmentId },
      data: { status: 'CANCELLED' },
    });

    const result = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(result).toBeNull();

    await expect(
      prisma.workout.count({
        where: { programAssignmentId: fixture.assignmentId },
      }),
    ).resolves.toBe(0);
  });

  it('returns null when the workout belongs to another program version', async () => {
    const fixture = await createFixture();

    const result = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.anotherProgramWorkoutId,
    });

    expect(result).toBeNull();

    await expect(
      prisma.workout.count({
        where: { programAssignmentId: fixture.assignmentId },
      }),
    ).resolves.toBe(0);
  });

  it('should set assignment startedAt only on the first workout start', async () => {
    const fixture = await createFixture();

    const firstWorkout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(firstWorkout).not.toBeNull();

    const firstStartedAt = new Date('2030-01-15T10:00:00.000Z');

    const firstResult = await repository.startWorkout({
      id: firstWorkout!.id,
      athleteId: fixture.athleteId,
      startedAt: firstStartedAt,
    });

    expect(firstResult).toMatchObject({
      id: firstWorkout!.id,
      status: 'IN_PROGRESS',
      startedAt: firstStartedAt,
    });

    const assignmentAfterFirstStart = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: { startedAt: true },
    });

    expect(assignmentAfterFirstStart?.startedAt).toEqual(firstStartedAt);

    // Create another workout from the same assignment.
    const secondWorkout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(secondWorkout).not.toBeNull();

    const secondStartedAt = new Date('2030-01-16T10:00:00.000Z');

    const secondResult = await repository.startWorkout({
      id: secondWorkout!.id,
      athleteId: fixture.athleteId,
      startedAt: secondStartedAt,
    });

    expect(secondResult).toMatchObject({
      id: secondWorkout!.id,
      status: 'IN_PROGRESS',
      startedAt: secondStartedAt,
    });

    const assignmentAfterSecondStart = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: { startedAt: true },
    });

    // Assignment keeps the timestamp of its first workout.
    expect(assignmentAfterSecondStart?.startedAt).toEqual(firstStartedAt);
  });

  it('should not start a workout when its assignment is inactive', async () => {
    const fixture = await createFixture();

    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(workout).not.toBeNull();

    await prisma.trainingProgramAssignment.update({
      where: { id: fixture.assignmentId },
      data: { status: 'CANCELLED' },
    });

    const result = await repository.startWorkout({
      id: workout!.id,
      athleteId: fixture.athleteId,
      startedAt: new Date('2030-01-15T10:00:00.000Z'),
    });

    expect(result).toBeNull();

    const persistedWorkout = await prisma.workout.findUnique({
      where: { id: workout!.id },
      select: {
        status: true,
        startedAt: true,
      },
    });

    expect(persistedWorkout).toMatchObject({
      status: 'PLANNED',
      startedAt: null,
    });

    const assignment = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: { startedAt: true },
    });

    expect(assignment?.startedAt).toBeNull();
  });

  it('should complete an assignment when all workouts are completed', async () => {
    const fixture = await createFixture();

    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(workout).not.toBeNull();

    await prisma.workout.update({
      where: { id: workout!.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date('2030-01-15T11:00:00.000Z'),
      },
    });

    const completedAt = new Date('2030-01-15T12:00:00.000Z');

    const result = await assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
      assignmentId: fixture.assignmentId,
      athleteId: fixture.athleteId,
      completedAt,
    });

    expect(result.status).toBe('COMPLETED');

    if (result.status !== 'COMPLETED') {
      throw new Error('Expected assignment to be completed');
    }

    expect(result.assignment).toMatchObject({
      id: fixture.assignmentId,
      status: 'COMPLETED',
      completedAt,
    });

    const persistedAssignment = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    expect(persistedAssignment).toEqual({
      status: 'COMPLETED',
      completedAt,
    });
  });

  it('should not complete an assignment when a planned workout exists', async () => {
    const fixture = await createFixture();

    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(workout).not.toBeNull();

    const result = await assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
      assignmentId: fixture.assignmentId,
      athleteId: fixture.athleteId,
      completedAt: new Date('2030-01-15T12:00:00.000Z'),
    });

    expect(result).toEqual({
      status: 'HAS_UNFINISHED_WORKOUTS',
      unfinishedCount: 1,
    });

    const assignment = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    expect(assignment).toEqual({
      status: 'ACTIVE',
      completedAt: null,
    });
  });

  it('should not complete an assignment when an in-progress workout exists', async () => {
    const fixture = await createFixture();

    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });

    expect(workout).not.toBeNull();

    await prisma.workout.update({
      where: { id: workout!.id },
      data: {
        status: 'IN_PROGRESS',
        startedAt: new Date('2030-01-15T10:00:00.000Z'),
      },
    });

    const result = await assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
      assignmentId: fixture.assignmentId,
      athleteId: fixture.athleteId,
      completedAt: new Date('2030-01-15T12:00:00.000Z'),
    });

    expect(result).toEqual({
      status: 'HAS_UNFINISHED_WORKOUTS',
      unfinishedCount: 1,
    });

    const assignment = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    expect(assignment).toEqual({
      status: 'ACTIVE',
      completedAt: null,
    });
  });

  it('should not complete an inactive assignment', async () => {
    const fixture = await createFixture();

    await prisma.trainingProgramAssignment.update({
      where: { id: fixture.assignmentId },
      data: {
        status: 'CANCELLED',
      },
    });

    const result = await assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
      assignmentId: fixture.assignmentId,
      athleteId: fixture.athleteId,
      completedAt: new Date('2030-01-15T12:00:00.000Z'),
    });

    expect(result).toEqual({
      status: 'NOT_ACTIVE',
    });

    const assignment = await prisma.trainingProgramAssignment.findUnique({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    expect(assignment).toEqual({
      status: 'CANCELLED',
      completedAt: null,
    });
  });

  it('should keep assignment and workouts consistent during concurrent creation and completion', async () => {
    const fixture = await createFixture();

    const [createdWorkout, completionResult] = await Promise.all([
      repository.createFromProgram({
        athleteId: fixture.athleteId,
        assignmentId: fixture.assignmentId,
        programWorkoutId: fixture.programWorkoutId,
      }),

      assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
        assignmentId: fixture.assignmentId,
        athleteId: fixture.athleteId,
        completedAt: new Date(),
      }),
    ]);

    const assignment = await prisma.trainingProgramAssignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    const workoutCount = await prisma.workout.count({
      where: {
        programAssignmentId: fixture.assignmentId,
      },
    });

    if (completionResult.status === 'COMPLETED') {
      // Completion won the race.
      expect(createdWorkout).toBeNull();
      expect(assignment.status).toBe('COMPLETED');
      expect(assignment.completedAt).not.toBeNull();
      expect(workoutCount).toBe(0);
    } else {
      // Creation won the race.
      expect(completionResult).toEqual({
        status: 'HAS_UNFINISHED_WORKOUTS',
        unfinishedCount: 1,
      });

      expect(createdWorkout).not.toBeNull();
      expect(assignment.status).toBe('ACTIVE');
      expect(assignment.completedAt).toBeNull();
      expect(workoutCount).toBe(1);
    }
  });

  it('should complete an assignment only once under concurrent requests', async () => {
    const fixture = await createFixture();

    const firstCompletedAt = new Date('2030-01-15T12:00:00.000Z');
    const secondCompletedAt = new Date('2030-01-16T12:00:00.000Z');

    const results = await Promise.all([
      assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
        assignmentId: fixture.assignmentId,
        athleteId: fixture.athleteId,
        completedAt: firstCompletedAt,
      }),

      assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
        assignmentId: fixture.assignmentId,
        athleteId: fixture.athleteId,
        completedAt: secondCompletedAt,
      }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['COMPLETED', 'NOT_ACTIVE']);

    const completedResult = results.find((result) => result.status === 'COMPLETED');

    if (!completedResult || completedResult.status !== 'COMPLETED') {
      throw new Error('Expected exactly one successful completion');
    }

    const persistedAssignment = await prisma.trainingProgramAssignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    expect(persistedAssignment).toEqual({
      status: 'COMPLETED',
      completedAt: completedResult.assignment.completedAt,
    });
  });

  it('should wait for assignment lock and reject workout creation after completion', async () => {
    const fixture = await createFixture();

    let creationPromise: ReturnType<WorkoutsRepository['createFromProgram']> | undefined;

    let observedBlocking = false;

    // Transaction A locks the assignment row.
    await prisma.$transaction(
      async (tx) => {
        const [lockedRow] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "training_program_assignments"
        WHERE "id" = ${fixture.assignmentId}
        FOR UPDATE
      `;

        expect(lockedRow).toBeDefined();

        // Transaction B attempts to create a workout.
        creationPromise = repository.createFromProgram({
          athleteId: fixture.athleteId,
          assignmentId: fixture.assignmentId,
          programWorkoutId: fixture.programWorkoutId,
        });

        // Wait until PostgreSQL reports that B is blocked by A.
        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ is_blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1
            FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${lockedRow!.pid} = ANY(
                pg_blocking_pids(activity.pid)
              )
          ) AS is_blocked
        `;

          if (state?.is_blocked) {
            observedBlocking = true;
            break;
          }

          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        // Transaction A completes the assignment before releasing its lock.
        await tx.trainingProgramAssignment.update({
          where: { id: fixture.assignmentId },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
          },
        });
      },
      { timeout: 15_000 },
    );

    // After A commits, transaction B can continue.
    const createdWorkout = await creationPromise;

    expect(observedBlocking).toBe(true);
    expect(createdWorkout).toBeNull();

    const assignment = await prisma.trainingProgramAssignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { status: true },
    });

    expect(assignment.status).toBe('COMPLETED');

    const workoutCount = await prisma.workout.count({
      where: {
        programAssignmentId: fixture.assignmentId,
      },
    });

    expect(workoutCount).toBe(0);
  }, 20_000);

  it('should reject assignment completion when a concurrent transaction creates a workout', async () => {
    const fixture = await createFixture();

    let completionPromise:
      | ReturnType<TrainingProgramAssignmentRepository['completeAssignmentIfNoUnfinishedWorkouts']>
      | undefined;

    let observedBlocking = false;

    // Transaction A locks the assignment and creates a workout.
    await prisma.$transaction(
      async (tx) => {
        const [lockedRow] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "training_program_assignments"
        WHERE "id" = ${fixture.assignmentId}
        FOR UPDATE
      `;

        expect(lockedRow).toBeDefined();

        await tx.workout.create({
          data: {
            title: 'Concurrent Workout',
            athleteId: fixture.athleteId,
            createdById: fixture.athleteId,
            programAssignmentId: fixture.assignmentId,
            programWorkoutId: fixture.programWorkoutId,
            status: 'PLANNED',
          },
        });

        // Transaction B attempts to complete the assignment.
        completionPromise = assignmentRepository.completeAssignmentIfNoUnfinishedWorkouts({
          assignmentId: fixture.assignmentId,
          athleteId: fixture.athleteId,
          completedAt: new Date(),
        });

        // Verify B is waiting for A.
        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ is_blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1
            FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${lockedRow!.pid} = ANY(
                pg_blocking_pids(activity.pid)
              )
          ) AS is_blocked
        `;

          if (state?.is_blocked) {
            observedBlocking = true;
            break;
          }

          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        // Transaction A commits after leaving this callback.
      },
      { timeout: 15_000 },
    );

    const completionResult = await completionPromise;

    expect(observedBlocking).toBe(true);

    expect(completionResult).toEqual({
      status: 'HAS_UNFINISHED_WORKOUTS',
      unfinishedCount: 1,
    });

    const assignment = await prisma.trainingProgramAssignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    expect(assignment).toEqual({
      status: 'ACTIVE',
      completedAt: null,
    });

    const workouts = await prisma.workout.findMany({
      where: {
        programAssignmentId: fixture.assignmentId,
      },
      select: {
        status: true,
      },
    });

    expect(workouts).toEqual([{ status: 'PLANNED' }]);
  }, 20_000);

  it('serializes manual trainer-exercise workout creation with relationship termination', async () => {
    const fixture = await createFixture();
    const source = await prisma.exercise.create({
      data: {
        name: 'Trainer exercise for atomic workout race',
        source: 'TRAINER_CUSTOM',
        exerciseType: 'STRENGTH',
        createdById: fixture.trainerId,
      },
      select: { id: true },
    });
    cleanup.exerciseIds.push(source.id);

    const workoutData = {
      title: 'New workout with shared exercise',
      athlete: { connect: { id: fixture.athleteId } },
      createdBy: { connect: { id: fixture.athleteId } },
      exercises: {
        create: [
          {
            exercise: { connect: { id: source.id } },
            exerciseNameSnapshot: 'Trainer exercise for atomic workout race',
            exerciseTypeSnapshot: 'STRENGTH' as const,
            sortOrder: 0,
            sets: { create: [{ setNumber: 1, plannedReps: 10 }] },
          },
        ],
      },
    };

    let creationPromise: Promise<'CREATED' | 'DENIED' | 'OTHER'> | undefined;
    let observedBlocking = false;

    // A holds the same relationship row that termination would UPDATE.
    await prisma.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "trainer_athletes"
        WHERE "id" = ${fixture.trainerAthleteId}
        FOR UPDATE
      `;
        expect(locked).toBeDefined();

        // B's validation must wait for the shared relationship lock.
        creationPromise = repository
          .create(workoutData, fixture.athleteId, [source.id], async () => {})
          .then(
            () => 'CREATED' as const,
            (error: unknown) =>
              error instanceof BadRequestException ? ('DENIED' as const) : ('OTHER' as const),
          );

        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${locked!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            observedBlocking = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        // A commits revocation while B is blocked. B must then revalidate.
        await tx.trainerAthleteRelationship.update({
          where: { id: fixture.trainerAthleteId },
          data: { status: 'TERMINATED', endedAt: new Date(), endedById: fixture.trainerId },
        });
      },
      { timeout: 15_000 },
    );

    expect(observedBlocking).toBe(true);
    expect(await creationPromise).toBe('DENIED');
    expect(
      await prisma.workout.count({
        where: { athleteId: fixture.athleteId, title: workoutData.title },
      }),
    ).toBe(0);
  }, 20_000);

  it('locks the relationship before program assignment when termination races creation', async () => {
    const fixture = await createFixture();
    let creationPromise: Promise<'CREATED' | 'DENIED' | 'OTHER'> | undefined;
    let observedBlocking = false;

    await prisma.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "trainer_athletes"
        WHERE "id" = ${fixture.trainerAthleteId}
        FOR UPDATE
      `;
        expect(locked).toBeDefined();

        creationPromise = repository
          .createFromProgram({
            athleteId: fixture.athleteId,
            assignmentId: fixture.assignmentId,
            programWorkoutId: fixture.programWorkoutId,
          })
          .then(
            (result) => (result ? ('CREATED' as const) : ('DENIED' as const)),
            () => 'OTHER' as const,
          );

        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${locked!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            observedBlocking = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        await tx.trainerAthleteRelationship.update({
          where: { id: fixture.trainerAthleteId },
          data: { status: 'TERMINATED', endedAt: new Date(), endedById: fixture.trainerId },
        });
      },
      { timeout: 15_000 },
    );

    expect(observedBlocking).toBe(true);
    expect(await creationPromise).toBe('DENIED');
    expect(
      await prisma.workout.count({
        where: { programAssignmentId: fixture.assignmentId },
      }),
    ).toBe(0);
  }, 20_000);

  async function createManualTrainerWorkout(fixture: Awaited<ReturnType<typeof createFixture>>) {
    const shared = await prisma.exercise.create({
      data: {
        name: 'Shared Trainer Exercise For Planned Start',
        source: 'TRAINER_CUSTOM',
        exerciseType: 'STRENGTH',
        createdById: fixture.trainerId,
      },
      select: { id: true },
    });
    cleanup.exerciseIds.push(shared.id);
    const workout = await prisma.workout.create({
      data: {
        title: 'Manual trainer workout awaiting start',
        athleteId: fixture.athleteId,
        createdById: fixture.athleteId,
        exercises: {
          create: [
            {
              exerciseId: shared.id,
              exerciseNameSnapshot: 'Shared Trainer Exercise For Planned Start',
              exerciseTypeSnapshot: 'STRENGTH',
              sortOrder: 0,
              sets: {
                create: [{ setNumber: 1, plannedReps: 8 }],
              },
            },
          ],
        },
      },
      select: { id: true },
    });
    return { workoutId: workout.id, sharedId: shared.id };
  }

  it('starts a manual planned workout using a currently ACTIVE trainer relationship', async () => {
    const fixture = await createFixture();
    const manual = await createManualTrainerWorkout(fixture);
    const startedAt = new Date('2030-01-18T10:00:00Z');
    const started = await repository.startWorkout({
      id: manual.workoutId,
      athleteId: fixture.athleteId,
      startedAt,
    });
    expect(started).toMatchObject({
      id: manual.workoutId,
      status: 'IN_PROGRESS',
      startedAt,
    });
    const snapshot = await prisma.workoutExercise.findFirstOrThrow({
      where: { workoutId: manual.workoutId },
      select: { exerciseId: true, exerciseNameSnapshot: true },
    });
    expect(snapshot).toEqual({
      exerciseId: manual.sharedId,
      exerciseNameSnapshot: 'Shared Trainer Exercise For Planned Start',
    });
  });

  it('refuses a previously planned trainer workout after collaboration ends without deleting its history', async () => {
    const fixture = await createFixture();
    const manual = await createManualTrainerWorkout(fixture);
    await prisma.trainerAthleteRelationship.update({
      where: { id: fixture.trainerAthleteId },
      data: { status: 'TERMINATED', endedAt: new Date(), endedById: fixture.trainerId },
    });
    const started = await repository.startWorkout({
      id: manual.workoutId,
      athleteId: fixture.athleteId,
      startedAt: new Date(),
    });
    expect(started).toBeNull();
    const persisted = await prisma.workout.findUniqueOrThrow({
      where: { id: manual.workoutId },
      select: {
        status: true,
        startedAt: true,
        exercises: { select: { exerciseId: true, exerciseNameSnapshot: true } },
      },
    });
    expect(persisted).toMatchObject({
      status: 'PLANNED',
      startedAt: null,
      exercises: [
        {
          exerciseId: manual.sharedId,
          exerciseNameSnapshot: 'Shared Trainer Exercise For Planned Start',
        },
      ],
    });

    // Only the trainer-owned original is revoked: a global-only workout
    // remains startable regardless of the old relationship status.
    const ownGlobalWorkout = await prisma.workout.create({
      data: {
        title: 'Global-only workout after collaboration',
        athleteId: fixture.athleteId,
        createdById: fixture.athleteId,
        exercises: {
          create: [
            {
              exerciseId: fixture.exerciseId,
              exerciseNameSnapshot: 'Global Exercise',
              exerciseTypeSnapshot: 'STRENGTH',
              sortOrder: 0,
              sets: { create: [{ setNumber: 1, plannedReps: 5 }] },
            },
          ],
        },
      },
      select: { id: true },
    });
    const globalStarted = await repository.startWorkout({
      id: ownGlobalWorkout.id,
      athleteId: fixture.athleteId,
      startedAt: new Date(),
    });
    expect(globalStarted?.status).toBe('IN_PROGRESS');
  });

  it('waits for the relationship row before starting a manual workout and rejects a competing termination', async () => {
    const fixture = await createFixture();
    const manual = await createManualTrainerWorkout(fixture);
    let startPromise: ReturnType<WorkoutsRepository['startWorkout']> | undefined;
    let wasBlocked = false;

    await prisma.$transaction(
      async (tx) => {
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "trainer_athletes"
        WHERE "id" = ${fixture.trainerAthleteId}
        FOR UPDATE
      `;
        expect(holder).toBeDefined();

        startPromise = repository.startWorkout({
          id: manual.workoutId,
          athleteId: fixture.athleteId,
          startedAt: new Date(),
        });
        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            wasBlocked = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }
        await tx.trainerAthleteRelationship.update({
          where: { id: fixture.trainerAthleteId },
          data: { status: 'TERMINATED', endedAt: new Date(), endedById: fixture.trainerId },
        });
      },
      { timeout: 15_000 },
    );

    expect(wasBlocked).toBe(true);
    expect(await startPromise).toBeNull();
    const status = await prisma.workout.findUniqueOrThrow({
      where: { id: manual.workoutId },
      select: { status: true, startedAt: true },
    });
    expect(status).toEqual({ status: 'PLANNED', startedAt: null });
  }, 20_000);

  it('blocks an assigned program start when the original relationship ended but the assignment is still ACTIVE', async () => {
    const fixture = await createFixture();
    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });
    expect(workout).not.toBeNull();

    await prisma.trainerAthleteRelationship.update({
      where: { id: fixture.trainerAthleteId },
      data: { status: 'TERMINATED', endedAt: new Date(), endedById: fixture.trainerId },
    });
    const result = await repository.startWorkout({
      id: workout!.id,
      athleteId: fixture.athleteId,
      startedAt: new Date(),
    });
    expect(result).toBeNull();
    const [assignment, persisted] = await Promise.all([
      prisma.trainingProgramAssignment.findUniqueOrThrow({
        where: { id: fixture.assignmentId },
        select: { status: true, startedAt: true },
      }),
      prisma.workout.findUniqueOrThrow({
        where: { id: workout!.id },
        select: { status: true, startedAt: true },
      }),
    ]);
    expect(assignment).toEqual({ status: 'ACTIVE', startedAt: null });
    expect(persisted).toEqual({ status: 'PLANNED', startedAt: null });
  });

  it('serializes assigned program starts against relationship termination', async () => {
    const fixture = await createFixture();
    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });
    expect(workout).not.toBeNull();

    let startPromise: ReturnType<WorkoutsRepository['startWorkout']> | undefined;
    let wasBlocked = false;
    await prisma.$transaction(
      async (tx) => {
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "trainer_athletes"
        WHERE "id" = ${fixture.trainerAthleteId}
        FOR UPDATE
      `;
        expect(holder).toBeDefined();
        startPromise = repository.startWorkout({
          id: workout!.id,
          athleteId: fixture.athleteId,
          startedAt: new Date(),
        });
        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            wasBlocked = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }
        await tx.trainerAthleteRelationship.update({
          where: { id: fixture.trainerAthleteId },
          data: { status: 'TERMINATED', endedAt: new Date(), endedById: fixture.trainerId },
        });
      },
      { timeout: 15_000 },
    );

    expect(wasBlocked).toBe(true);
    expect(await startPromise).toBeNull();
    const persisted = await prisma.workout.findUniqueOrThrow({
      where: { id: workout!.id },
      select: { status: true, startedAt: true },
    });
    expect(persisted).toEqual({ status: 'PLANNED', startedAt: null });
  }, 20_000);

  async function createPlannedSnapshotWorkout(
    athleteId: string,
    exerciseId: string,
    title: string,
  ) {
    return prisma.workout.create({
      data: {
        athleteId,
        createdById: athleteId,
        title,
        exercises: {
          create: [
            {
              exerciseId,
              exerciseNameSnapshot: title,
              exerciseTypeSnapshot: 'STRENGTH',
              sortOrder: 0,
              sets: { create: [{ setNumber: 1, plannedReps: 8 }] },
            },
          ],
        },
      },
      select: { id: true },
    });
  }

  it('allows only one concurrent workout completion and retains the winning timestamp', async () => {
    const fixture = await createFixture();
    const workout = await createPlannedSnapshotWorkout(
      fixture.athleteId,
      fixture.exerciseId,
      'Concurrent workout completion',
    );
    const started = await repository.startWorkout({
      id: workout.id,
      athleteId: fixture.athleteId,
      startedAt: new Date('2030-01-15T10:00:00Z'),
    });
    expect(started?.status).toBe('IN_PROGRESS');
    const set = started!.exercises[0]!.sets[0]!;
    await prisma.workoutSet.update({
      where: { id: set.id },
      data: {
        status: 'COMPLETED',
        actualReps: 8,
        completedAt: new Date('2030-01-15T10:30:00Z'),
      },
    });

    const timestamps = [new Date('2030-01-15T11:00:00Z'), new Date('2030-01-15T11:01:00Z')];
    const results = await Promise.all(
      timestamps.map((completedAt) =>
        repository.completeWorkout({
          id: workout.id,
          athleteId: fixture.athleteId,
          completedAt,
        }),
      ),
    );

    expect(results.map((result) => result.status).sort()).toEqual(['COMPLETED', 'NOT_IN_PROGRESS']);
    const winner = timestamps[results.findIndex((result) => result.status === 'COMPLETED')];
    const stored = await prisma.workout.findUniqueOrThrow({
      where: { id: workout.id },
      select: { status: true, completedAt: true },
    });
    expect(stored).toEqual({ status: 'COMPLETED', completedAt: winner });

    const replay = await repository.completeWorkout({
      id: workout.id,
      athleteId: fixture.athleteId,
      completedAt: new Date('2030-01-15T11:02:00Z'),
    });
    expect(replay).toEqual({ status: 'NOT_IN_PROGRESS' });
    expect(
      await prisma.workout.findUniqueOrThrow({
        where: { id: workout.id },
        select: { status: true, completedAt: true },
      }),
    ).toEqual(stored);
  });

  it.each(['GLOBAL', 'ATHLETE_CUSTOM', 'TRAINER_CUSTOM'] as const)(
    'does not start a planned manual workout with an archived %s exercise',
    async (source) => {
      const fixture = await createFixture();
      let exerciseId = fixture.exerciseId;

      if (source !== 'GLOBAL') {
        const created = await prisma.exercise.create({
          data: {
            name: `Archived ${source} exercise regression`,
            source,
            exerciseType: 'STRENGTH',
            createdById: source === 'ATHLETE_CUSTOM' ? fixture.athleteId : fixture.trainerId,
            ...(source === 'ATHLETE_CUSTOM' ? { visibility: 'PRIVATE' as const } : {}),
          },
          select: { id: true },
        });
        cleanup.exerciseIds.push(created.id);
        exerciseId = created.id;
      }

      const title = `Historical ${source} exercise snapshot`;
      const workout = await createPlannedSnapshotWorkout(fixture.athleteId, exerciseId, title);

      // Archiving is a regular row UPDATE and must be visible to startWorkout.
      await prisma.exercise.update({
        where: { id: exerciseId },
        data: { isArchived: true },
      });

      const started = await repository.startWorkout({
        id: workout.id,
        athleteId: fixture.athleteId,
        startedAt: new Date(),
      });

      expect(started).toBeNull();
      const persisted = await prisma.workout.findUniqueOrThrow({
        where: { id: workout.id },
        select: {
          status: true,
          startedAt: true,
          exercises: {
            select: { exerciseId: true, exerciseNameSnapshot: true },
          },
        },
      });
      expect(persisted).toEqual({
        status: 'PLANNED',
        startedAt: null,
        exercises: [{ exerciseId, exerciseNameSnapshot: title }],
      });
    },
  );

  it('keeps already-started workout history when its exercise is archived later', async () => {
    const fixture = await createFixture();
    const workout = await createPlannedSnapshotWorkout(
      fixture.athleteId,
      fixture.exerciseId,
      'Snapshot retained after archival',
    );
    const start = await repository.startWorkout({
      id: workout.id,
      athleteId: fixture.athleteId,
      startedAt: new Date(),
    });
    expect(start?.status).toBe('IN_PROGRESS');

    await prisma.exercise.update({
      where: { id: fixture.exerciseId },
      data: { isArchived: true },
    });
    const persisted = await prisma.workout.findUniqueOrThrow({
      where: { id: workout.id },
      select: {
        status: true,
        exercises: { select: { exerciseNameSnapshot: true } },
      },
    });
    expect(persisted.status).toBe('IN_PROGRESS');
    expect(persisted.exercises[0]?.exerciseNameSnapshot).toBe('Snapshot retained after archival');
  });

  it('rejects program workout starts when a referenced global exercise is archived', async () => {
    const fixture = await createFixture();
    const created = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });
    expect(created).not.toBeNull();

    await prisma.exercise.update({
      where: { id: fixture.exerciseId },
      data: { isArchived: true },
    });
    const result = await repository.startWorkout({
      id: created!.id,
      athleteId: fixture.athleteId,
      startedAt: new Date(),
    });
    expect(result).toBeNull();

    const [stored, assignment] = await Promise.all([
      prisma.workout.findUniqueOrThrow({
        where: { id: created!.id },
        select: {
          status: true,
          startedAt: true,
          exercises: { select: { exerciseNameSnapshot: true } },
        },
      }),
      prisma.trainingProgramAssignment.findUniqueOrThrow({
        where: { id: fixture.assignmentId },
        select: { status: true, startedAt: true },
      }),
    ]);
    expect(stored.status).toBe('PLANNED');
    expect(stored.startedAt).toBeNull();
    expect(stored.exercises).toEqual([{ exerciseNameSnapshot: 'Bench Press Snapshot' }]);
    expect(assignment).toEqual({ status: 'ACTIVE', startedAt: null });
  });

  it('waits for a concurrent exercise archive and rejects a stale planned start', async () => {
    const fixture = await createFixture();
    const workout = await createPlannedSnapshotWorkout(
      fixture.athleteId,
      fixture.exerciseId,
      'Archived during concurrent start',
    );

    let startPromise: ReturnType<WorkoutsRepository['startWorkout']> | undefined;
    let observedBlocking = false;

    await prisma.$transaction(
      async (tx) => {
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "exercises"
        WHERE "id" = ${fixture.exerciseId}
        FOR UPDATE
      `;
        expect(holder).toBeDefined();

        startPromise = repository.startWorkout({
          id: workout.id,
          athleteId: fixture.athleteId,
          startedAt: new Date(),
        });

        // Confirm the real PostgreSQL backend is blocked on the exercise row;
        // polling state is safer than relying on a timing-only promise race.
        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            observedBlocking = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        // Archive commits first; start must re-read the updated flag.
        await tx.exercise.update({
          where: { id: fixture.exerciseId },
          data: { isArchived: true },
        });
      },
      { timeout: 15_000 },
    );

    expect(observedBlocking).toBe(true);
    expect(await startPromise).toBeNull();
    const stored = await prisma.workout.findUniqueOrThrow({
      where: { id: workout.id },
      select: {
        status: true,
        startedAt: true,
        exercises: { select: { exerciseNameSnapshot: true } },
      },
    });
    expect(stored).toEqual({
      status: 'PLANNED',
      startedAt: null,
      exercises: [{ exerciseNameSnapshot: 'Archived during concurrent start' }],
    });
  }, 20_000);

  it('rolls back the assignment start timestamp when a competing cancellation wins', async () => {
    const fixture = await createFixture();
    const workout = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });
    expect(workout).not.toBeNull();

    let startOutcome: Promise<unknown> | undefined;
    let observedBlocking = false;

    await prisma.$transaction(
      async (tx) => {
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
          SELECT pg_backend_pid()::integer AS pid
          FROM "exercises"
          WHERE "id" = ${fixture.exerciseId}
          FOR UPDATE
        `;
        expect(holder).toBeDefined();

        startOutcome = repository
          .startWorkout({
            id: workout!.id,
            athleteId: fixture.athleteId,
            startedAt: new Date('2030-01-15T10:00:00Z'),
          })
          .then(
            (result) => result,
            (error: unknown) => error,
          );

        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
            SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity AS activity
              WHERE activity.datname = current_database()
                AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
            ) AS blocked
          `;
          if (state?.blocked) {
            observedBlocking = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        await tx.workout.update({
          where: { id: workout!.id, status: 'PLANNED' },
          data: { status: 'CANCELLED' },
        });
      },
      { timeout: 15_000 },
    );

    const outcome = await startOutcome;
    expect(observedBlocking).toBe(true);
    expect(outcome).toBeInstanceOf(WorkoutStartStateChanged);

    const [stored, assignment] = await Promise.all([
      prisma.workout.findUniqueOrThrow({
        where: { id: workout!.id },
        select: { status: true, startedAt: true },
      }),
      prisma.trainingProgramAssignment.findUniqueOrThrow({
        where: { id: fixture.assignmentId },
        select: { status: true, startedAt: true },
      }),
    ]);
    expect(stored).toEqual({ status: 'CANCELLED', startedAt: null });
    expect(assignment).toEqual({ status: 'ACTIVE', startedAt: null });
  }, 20_000);

  // PR #67: both ways of creating a workout must synchronize with archival,
  // not merely validate isArchived in a separate Prisma query.
  function manualWorkoutWithExercise(athleteId: string, exerciseId: string, title: string) {
    return {
      title,
      athlete: { connect: { id: athleteId } },
      createdBy: { connect: { id: athleteId } },
      exercises: {
        create: [
          {
            exercise: { connect: { id: exerciseId } },
            exerciseNameSnapshot: 'Exercise name at workout creation',
            exerciseTypeSnapshot: 'STRENGTH' as const,
            sortOrder: 0,
            sets: { create: [{ setNumber: 1, plannedReps: 8 }] },
          },
        ],
      },
    };
  }

  it('refuses manual creation after archiving the referenced global exercise', async () => {
    const fixture = await createFixture();
    await prisma.exercise.update({
      where: { id: fixture.exerciseId },
      data: { isArchived: true },
    });

    await expect(
      repository.create(
        manualWorkoutWithExercise(
          fixture.athleteId,
          fixture.exerciseId,
          'Archived source manual creation',
        ),
        fixture.athleteId,
        [fixture.exerciseId],
        async () => {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(
      await prisma.workout.count({
        where: {
          athleteId: fixture.athleteId,
          title: 'Archived source manual creation',
        },
      }),
    ).toBe(0);
  });

  it('refuses program workout creation when the published version references an archived exercise', async () => {
    const fixture = await createFixture();
    await prisma.exercise.update({
      where: { id: fixture.exerciseId },
      data: { isArchived: true },
    });

    const created = await repository.createFromProgram({
      athleteId: fixture.athleteId,
      assignmentId: fixture.assignmentId,
      programWorkoutId: fixture.programWorkoutId,
    });
    expect(created).toBeNull();
    expect(
      await prisma.workout.count({
        where: { programAssignmentId: fixture.assignmentId },
      }),
    ).toBe(0);
    const assignment = await prisma.trainingProgramAssignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { status: true, startedAt: true },
    });
    expect(assignment).toEqual({ status: 'ACTIVE', startedAt: null });
  });

  it('serializes manual workout creation with a concurrent exercise archive', async () => {
    const fixture = await createFixture();
    const title = 'Blocked by concurrent archive';
    let creationPromise: Promise<'CREATED' | 'DENIED' | 'OTHER'> | undefined;
    let observedBlocking = false;

    await prisma.$transaction(
      async (tx) => {
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "exercises"
        WHERE "id" = ${fixture.exerciseId}
        FOR UPDATE
      `;
        expect(holder).toBeDefined();

        // This transaction starts after A holds the exercise lock. It must
        // wait on FOR SHARE rather than validating a stale isArchived flag.
        creationPromise = repository
          .create(
            manualWorkoutWithExercise(fixture.athleteId, fixture.exerciseId, title),
            fixture.athleteId,
            [fixture.exerciseId],
            async () => {},
          )
          .then(
            () => 'CREATED' as const,
            (error: unknown) =>
              error instanceof BadRequestException ? ('DENIED' as const) : ('OTHER' as const),
          );

        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            observedBlocking = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        // Archive commits first. The waiting creation must observe the new
        // isArchived=true flag under its lock and avoid writing anything.
        await tx.exercise.update({
          where: { id: fixture.exerciseId },
          data: { isArchived: true },
        });
      },
      { timeout: 15_000 },
    );

    expect(observedBlocking).toBe(true);
    expect(await creationPromise).toBe('DENIED');
    expect(
      await prisma.workout.count({
        where: { athleteId: fixture.athleteId, title },
      }),
    ).toBe(0);
  }, 20_000);

  it('serializes creation from an assigned program with a concurrent exercise archive', async () => {
    const fixture = await createFixture();
    let creationPromise: Promise<'CREATED' | 'DENIED' | 'OTHER'> | undefined;
    let observedBlocking = false;

    await prisma.$transaction(
      async (tx) => {
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid()::integer AS pid
        FROM "exercises"
        WHERE "id" = ${fixture.exerciseId}
        FOR UPDATE
      `;
        expect(holder).toBeDefined();

        creationPromise = repository
          .createFromProgram({
            athleteId: fixture.athleteId,
            assignmentId: fixture.assignmentId,
            programWorkoutId: fixture.programWorkoutId,
          })
          .then(
            (result) => (result ? ('CREATED' as const) : ('DENIED' as const)),
            () => 'OTHER' as const,
          );

        for (let attempt = 0; attempt < 60; attempt++) {
          const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
          ) AS blocked
        `;
          if (state?.blocked) {
            observedBlocking = true;
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }

        await tx.exercise.update({
          where: { id: fixture.exerciseId },
          data: { isArchived: true },
        });
      },
      { timeout: 15_000 },
    );

    expect(observedBlocking).toBe(true);
    expect(await creationPromise).toBe('DENIED');
    expect(
      await prisma.workout.count({
        where: { programAssignmentId: fixture.assignmentId },
      }),
    ).toBe(0);
  }, 20_000);

  it('retains created workout snapshots when exercise archival occurs after creation', async () => {
    const fixture = await createFixture();
    const created = await repository.create(
      manualWorkoutWithExercise(
        fixture.athleteId,
        fixture.exerciseId,
        'Snapshot preserved after creation and later archive',
      ),
      fixture.athleteId,
      [fixture.exerciseId],
      async () => {},
    );
    expect(created.status).toBe('PLANNED');

    await prisma.exercise.update({
      where: { id: fixture.exerciseId },
      data: { isArchived: true },
    });

    const persisted = await prisma.workout.findUniqueOrThrow({
      where: { id: created.id },
      select: {
        status: true,
        exercises: { select: { exerciseId: true, exerciseNameSnapshot: true } },
      },
    });
    expect(persisted).toEqual({
      status: 'PLANNED',
      exercises: [
        {
          exerciseId: fixture.exerciseId,
          exerciseNameSnapshot: 'Exercise name at workout creation',
        },
      ],
    });
  });
});
