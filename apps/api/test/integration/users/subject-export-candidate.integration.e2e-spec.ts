import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '#prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  collectSyntheticSubjectExport,
  subjectExportModelCoverage,
  subjectExportTestDatabase,
  SUBJECT_EXPORT_ROW_LIMIT,
} from '../../support/subject-export-candidate.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Synthetic subject export candidate (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const userIds: string[] = [];
  const exerciseIds: string[] = [];
  const programIds: string[] = [];
  const versionIds: string[] = [];
  const relationshipIds: string[] = [];
  const assignmentIds: string[] = [];
  const workoutIds: string[] = [];
  const stamp = new Date('2026-12-24T10:00:00.000Z');
  const suffix = randomUUID();
  const subjectEmail = (label: string) => `privacy-export-fixture-${label}-${suffix}@example.test`;

  async function fixture(label: 'first' | 'second', creatorId?: string) {
    const marker = `${label}-${suffix}`;
    const subject = await prisma.user.create({
      data: {
        email: subjectEmail(label),
        passwordHash: `credential-${marker}`,
        emailVerified: true,
        role: 'ATHLETE',
        preferredLocale: 'uk',
        autoRestTimer: true,
        restDurationSeconds: 60,
        profile: {
          create: {
            displayName: `profile-${marker}`,
            heightCm: 193,
            weightKg: '81.25',
            birthday: new Date('1998-07-09T00:00:00.000Z'),
            avatarUrl: `https://example.test/secret-${marker}`,
          },
        },
        notificationSettings: { create: {} },
        notificationPreferences: {
          create: {
            category: 'WORKOUT',
            channel: 'LOCAL_REMINDER',
            enabled: true,
            consentedAt: stamp,
          },
        },
        accountDeletionRequest: { create: { requestedAt: stamp } },
      },
      select: { id: true, email: true },
    });
    userIds.push(subject.id);
    const trainer = await prisma.user.create({
      data: {
        email: subjectEmail(`${label}-trainer`),
        passwordHash: `trainer-secret-${marker}`,
        role: 'TRAINER',
      },
      select: { id: true, email: true },
    });
    userIds.push(trainer.id);
    const relationship = await prisma.trainerAthleteRelationship.create({
      data: {
        trainerId: trainer.id,
        athleteId: subject.id,
        initiatedById: trainer.id,
        status: 'TERMINATED',
        respondedAt: stamp,
        endedAt: stamp,
        endReason: `private-reason-${marker}`,
      },
      select: { id: true },
    });
    relationshipIds.push(relationship.id);
    const program = await prisma.trainingProgram.create({
      data: { trainerId: trainer.id, status: 'PUBLISHED' },
      select: { id: true },
    });
    programIds.push(program.id);
    const version = await prisma.trainingProgramVersion.create({
      data: {
        programId: program.id,
        version: 1,
        title: `private-program-${marker}`,
        status: 'PUBLISHED',
        publishedAt: stamp,
      },
      select: { id: true },
    });
    versionIds.push(version.id);
    const programWorkout = await prisma.trainingProgramWorkout.create({
      data: {
        versionId: version.id,
        weekNumber: 1,
        dayNumber: 1,
        title: `private-prescription-${marker}`,
      },
      select: { id: true },
    });
    const assignment = await prisma.trainingProgramAssignment.create({
      data: {
        versionId: version.id,
        trainerAthleteId: relationship.id,
        athleteId: subject.id,
        assignedById: trainer.id,
        status: 'TERMINATED',
        assignedAt: stamp,
        endedAt: stamp,
      },
      select: { id: true },
    });
    assignmentIds.push(assignment.id);
    const exercise = await prisma.exercise.create({
      data: {
        name: `private-library-${marker}`,
        source: 'TRAINER_CUSTOM',
        visibility: 'PRIVATE',
        createdById: trainer.id,
      },
      select: { id: true },
    });
    exerciseIds.push(exercise.id);
    const workout = await prisma.workout.create({
      data: {
        // Second athlete's workout was created by the first subject. A
        // creator-based export would incorrectly disclose it to the first.
        athleteId: subject.id,
        createdById: creatorId ?? trainer.id,
        status: 'COMPLETED',
        title: `private-workout-${marker}`,
        notes: `private-note-${marker}`,
        startedAt: stamp,
        completedAt: stamp,
        programAssignmentId: assignment.id,
        programWorkoutId: programWorkout.id,
        idempotencyKey: `private-key-${marker}`,
        exercises: {
          create: {
            exerciseId: exercise.id,
            exerciseNameSnapshot: `historical-movement-${marker}`,
            exerciseTypeSnapshot: 'STRENGTH',
            sortOrder: 0,
            sets: {
              create: {
                setNumber: 1,
                status: 'COMPLETED',
                plannedWeightKg: '99.99',
                actualWeightKg: label === 'first' ? '81.25' : '52.75',
                actualReps: 6,
                completedAt: stamp,
              },
            },
          },
        },
      },
      select: { id: true, exercises: { select: { id: true, sets: { select: { id: true } } } } },
    });
    workoutIds.push(workout.id);
    const measurement = await prisma.bodyMeasurement.create({
      data: {
        userId: subject.id,
        weightKg: label === 'first' ? '81.25' : '52.75',
        measuredAt: stamp,
        notes: `private-measurement-${marker}`,
      },
      select: { id: true },
    });
    const notification = await prisma.notification.create({
      data: {
        recipientId: subject.id,
        eventId: `event-${marker}`,
        scope: 'USER',
        category: 'WORKOUT',
        type: 'workout.synthetic',
        templateKey: 'synthetic.template',
        resourceId: `private-target-${marker}`,
        createdAt: stamp,
      },
      select: { id: true },
    });
    await prisma.notification.create({
      data: {
        recipientId: subject.id,
        eventId: `admin-event-${marker}`,
        scope: 'ADMIN',
        category: 'ACCOUNT',
        type: 'private-admin-event',
        templateKey: 'synthetic.admin',
        createdAt: stamp,
      },
    });
    await prisma.session.create({
      data: {
        id: `session-secret-${marker}`,
        userId: subject.id,
        createdAt: stamp,
        expiresAt: new Date('2026-12-25T10:00:00.000Z'),
        lastActiveAt: stamp,
        metadata: { sensitive: `private-session-metadata-${marker}` },
      },
    });
    return {
      subject,
      trainer,
      relationship,
      assignment,
      workout,
      measurement,
      notification,
      marker,
    };
  }

  let first: Awaited<ReturnType<typeof fixture>>;
  let second: Awaited<ReturnType<typeof fixture>>;

  beforeAll(async () => {
    useTestDatabase();
    const { connectionString } = subjectExportTestDatabase(process.env);
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    first = await fixture('first');
    second = await fixture('second', first.subject.id);
  }, 25_000);

  afterAll(async () => {
    if (!prisma) return;
    try {
      await prisma.workout.deleteMany({ where: { id: { in: workoutIds } } });
      await prisma.trainingProgramAssignment.deleteMany({ where: { id: { in: assignmentIds } } });
      await prisma.trainingProgramVersion.deleteMany({ where: { id: { in: versionIds } } });
      await prisma.trainingProgram.deleteMany({ where: { id: { in: programIds } } });
      await prisma.trainerAthleteRelationship.deleteMany({
        where: { id: { in: relationshipIds } },
      });
      await prisma.exercise.deleteMany({ where: { id: { in: exerciseIds } } });
      await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await prisma.$disconnect();
    }
  }, 20_000);

  it('classifies every current Prisma model and never claims a complete export', () => {
    expect(Object.keys(subjectExportModelCoverage).sort()).toEqual(
      Object.values(Prisma.ModelName).sort(),
    );
  });

  it.each([
    {
      NODE_ENV: 'production',
      TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x_test',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1/x_test',
    },
    {
      NODE_ENV: 'test',
      TEST_DATABASE_URL: 'postgresql://u:p@remote.example/x_test',
      DATABASE_URL: 'postgresql://u:p@remote.example/x_test',
    },
    {
      NODE_ENV: 'test',
      TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1/live',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1/live',
    },
    {
      NODE_ENV: 'test',
      TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x_test?host=remote.example',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1/x_test?host=remote.example',
    },
    {
      NODE_ENV: 'test',
      TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x_test',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1/other_test',
    },
  ])('rejects an unsafe environment before connecting', (env) => {
    expect(() => subjectExportTestDatabase(env)).toThrow('unsafe-environment');
  });

  it('collects both subjects independently with exact persisted facts and no foreign or credential data', async () => {
    for (const [own, foreign, weight] of [
      [first, second, '81.25'],
      [second, first, '52.75'],
    ] as const) {
      const json = await collectSyntheticSubjectExport(own.subject);
      // The parsed artifact remains in test memory only.
      const parsed: unknown = JSON.parse(json);
      expect(parsed).toMatchObject({
        format: 'ovranto-synthetic-subject-export-candidate',
        version: 1,
        complete: false,
        snapshotAt: expect.any(String),
        account: {
          id: own.subject.id,
          email: own.subject.email,
          role: 'ATHLETE',
          profile: {
            displayName: `profile-${own.marker}`,
            weightKg: '81.25',
            birthday: '1998-07-09T00:00:00.000Z',
          },
          accountDeletionRequest: { requestedAt: stamp.toISOString() },
          notificationSettings: { quietHoursEnabled: true },
        },
        counts: {
          measurements: 1,
          relationships: 1,
          assignments: 1,
          workouts: 1,
          workoutExercises: 1,
          workoutSets: 1,
          notificationPreferences: 1,
          notifications: 1,
        },
        measurements: [
          { id: own.measurement.id, weightKg: weight, measuredAt: stamp.toISOString() },
        ],
        relationships: [{ id: own.relationship.id, status: 'TERMINATED' }],
        assignments: [
          { id: own.assignment.id, trainerAthleteId: own.relationship.id, status: 'TERMINATED' },
        ],
        workouts: [
          { id: own.workout.id, programAssignmentId: own.assignment.id, status: 'COMPLETED' },
        ],
        workoutExercises: [
          {
            id: own.workout.exercises[0]!.id,
            workoutId: own.workout.id,
            exerciseNameSnapshot: `historical-movement-${own.marker}`,
          },
        ],
        workoutSets: [
          { id: own.workout.exercises[0]!.sets[0]!.id, actualWeightKg: weight, actualReps: 6 },
        ],
        notificationPreferences: [
          { category: 'WORKOUT', channel: 'LOCAL_REMINDER', enabled: true },
        ],
        notifications: [{ id: own.notification.id, type: 'workout.synthetic' }],
      });
      for (const secret of [
        foreign.marker,
        foreign.subject.id,
        foreign.trainer.id,
        foreign.workout.id,
        foreign.assignment.id,
        foreign.measurement.id,
        foreign.notification.id,
        own.trainer.id,
        own.trainer.email,
        `credential-${own.marker}`,
        `session-secret-${own.marker}`,
        `private-session-metadata-${own.marker}`,
        `secret-${own.marker}`,
        `private-program-${own.marker}`,
        `private-library-${own.marker}`,
        `private-workout-${own.marker}`,
        `private-note-${own.marker}`,
        `private-measurement-${own.marker}`,
        'private-admin-event',
        '99.99',
        'passwordHash',
        'avatarUrl',
        'idempotencyKey',
        'plannedWeightKg',
        'resourceId',
        'eventId',
      ])
        expect(json).not.toContain(secret);
    }
    expect(await prisma.workout.count({ where: { id: { in: workoutIds } } })).toBe(2);
  });

  it('denies mismatched, non-synthetic, and non-athlete identities', async () => {
    await expect(
      collectSyntheticSubjectExport({ id: first.subject.id, email: second.subject.email }),
    ).rejects.toThrow('subject-not-eligible');
    await expect(
      collectSyntheticSubjectExport({ id: first.subject.id, email: 'non-test@example.com' }),
    ).rejects.toThrow('subject-not-eligible');
    await expect(collectSyntheticSubjectExport(first.trainer)).rejects.toThrow(
      'subject-not-eligible',
    );
  });

  it('stops instead of disclosing an inconsistent foreign assignment link', async () => {
    await prisma.workout.update({
      where: { id: first.workout.id },
      data: { programAssignmentId: second.assignment.id },
    });
    try {
      await expect(collectSyntheticSubjectExport(first.subject)).rejects.toThrow('scope-integrity');
    } finally {
      await prisma.workout.update({
        where: { id: first.workout.id },
        data: { programAssignmentId: first.assignment.id },
      });
    }
  });

  it('fails closed on a large section instead of silently truncating it', async () => {
    const rows = Array.from({ length: SUBJECT_EXPORT_ROW_LIMIT }, () => ({
      id: randomUUID(),
      userId: first.subject.id,
      weightKg: '75.00',
      measuredAt: stamp,
    }));
    await prisma.bodyMeasurement.createMany({ data: rows });
    try {
      await expect(collectSyntheticSubjectExport(first.subject)).rejects.toThrow('section-limit');
    } finally {
      await prisma.bodyMeasurement.deleteMany({
        where: { id: { in: rows.map((row) => row.id) }, userId: first.subject.id },
      });
    }
  });
});
