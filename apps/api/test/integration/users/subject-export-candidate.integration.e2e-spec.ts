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
  const ownedExerciseIds: string[] = [];
  const templateIds: string[] = [];
  const folderIds: string[] = [];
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
            heightCm: 176,
            weightKg: '73.45',
            birthday: new Date('1994-03-16T00:00:00.000Z'),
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
    const revoked = label === 'second';
    const trainerProfile = await prisma.trainerProfile.create({
      data: {
        userId: subject.id,
        bio: `omitted-bio-${marker}`,
        isActive: !revoked,
        approvedAt: stamp,
        approvedById: trainer.id,
        ...(revoked ? { revokedAt: stamp, revokedById: trainer.id } : {}),
      },
      select: { id: true },
    });
    const application = await prisma.trainerApplication.create({
      data: {
        userId: subject.id,
        status: revoked ? 'REVOKED' : 'APPROVED',
        applicantNote: `omitted-applicant-note-${marker}`,
        reviewerId: trainer.id,
        reviewedAt: stamp,
        reviewReason: `omitted-review-reason-${marker}`,
        ...(revoked
          ? { revokedAt: stamp, revokedById: trainer.id, revokeReason: `omitted-revoke-${marker}` }
          : {}),
      },
      select: { id: true },
    });
    const ownedExercise = await prisma.exercise.create({
      data: {
        createdById: subject.id,
        name: `omitted-owned-exercise-name-${marker}`,
        description: `omitted-exercise-description-${marker}`,
        instructions: `omitted-exercise-instructions-${marker}`,
        source: revoked ? 'ATHLETE_CUSTOM' : 'TRAINER_CUSTOM',
        visibility: 'PRIVATE',
        isArchived: revoked,
        // The source of this copy is a separate, foreign-owned exercise.
        ...(revoked ? { copiedFromExerciseId: exercise.id } : {}),
      },
      select: { id: true },
    });
    ownedExerciseIds.push(ownedExercise.id);
    const folder = await prisma.templateFolder.create({
      data: {
        ownerId: subject.id,
        name: `omitted-folder-name-${marker}`,
        sortOrder: 0,
        archivedAt: revoked ? stamp : null,
      },
      select: { id: true },
    });
    folderIds.push(folder.id);
    const template = await prisma.workoutTemplate.create({
      data: {
        ownerId: subject.id,
        folderId: folder.id,
        title: `omitted-template-title-${marker}`,
        notes: `omitted-template-notes-${marker}`,
        sortOrder: 0,
        archivedAt: revoked ? stamp : null,
      },
      select: { id: true },
    });
    templateIds.push(template.id);
    const ownedProgram = await prisma.trainingProgram.create({
      data: { trainerId: subject.id, status: revoked ? 'ARCHIVED' : 'PUBLISHED' },
      select: { id: true },
    });
    programIds.push(ownedProgram.id);
    const ownedVersion = await prisma.trainingProgramVersion.create({
      data: {
        programId: ownedProgram.id,
        version: 1,
        status: 'PUBLISHED',
        publishedAt: stamp,
        title: `omitted-owned-version-title-${marker}`,
        description: `omitted-owned-version-description-${marker}`,
      },
      select: { id: true },
    });
    versionIds.push(ownedVersion.id);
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
                actualWeightKg: label === 'first' ? '73.45' : '52.75',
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
        weightKg: label === 'first' ? '73.45' : '52.75',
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
      exercise,
      program,
      version,
      trainerProfile,
      application,
      ownedExercise,
      folder,
      template,
      ownedProgram,
      ownedVersion,
      revoked,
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
      await prisma.workoutTemplate.deleteMany({ where: { id: { in: templateIds } } });
      await prisma.templateFolder.deleteMany({ where: { id: { in: folderIds } } });
      await prisma.exercise.deleteMany({ where: { id: { in: ownedExerciseIds } } });
      await prisma.exercise.deleteMany({ where: { id: { in: exerciseIds } } });
      await prisma.trainerApplication.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.trainerProfile.deleteMany({ where: { userId: { in: userIds } } });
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
      [first, second, '73.45'],
      [second, first, '52.75'],
    ] as const) {
      const json = await collectSyntheticSubjectExport(own.subject);
      // The parsed artifact remains in test memory only.
      const parsed: unknown = JSON.parse(json);
      expect(parsed).toMatchObject({
        format: 'ovranto-synthetic-subject-export-candidate',
        version: 2,
        complete: false,
        snapshotAt: expect.any(String),
        account: {
          id: own.subject.id,
          email: own.subject.email,
          role: 'ATHLETE',
          profile: {
            displayName: `profile-${own.marker}`,
            weightKg: '73.45',
            birthday: '1994-03-16T00:00:00.000Z',
          },
          trainerProfile: {
            id: own.trainerProfile.id,
            isActive: !own.revoked,
            approvedAt: stamp.toISOString(),
            revokedAt: own.revoked ? stamp.toISOString() : null,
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
          trainerApplications: 1,
          ownedExercises: 1,
          ownedTemplateFolders: 1,
          ownedWorkoutTemplates: 1,
          ownedPrograms: 1,
          ownedProgramVersions: 1,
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
        trainerApplications: [
          {
            id: own.application.id,
            status: own.revoked ? 'REVOKED' : 'APPROVED',
            reviewedAt: stamp.toISOString(),
            revokedAt: own.revoked ? stamp.toISOString() : null,
          },
        ],
        ownedExercises: [
          {
            id: own.ownedExercise.id,
            source: own.revoked ? 'ATHLETE_CUSTOM' : 'TRAINER_CUSTOM',
            isArchived: own.revoked,
          },
        ],
        ownedTemplateFolders: [
          { id: own.folder.id, archivedAt: own.revoked ? stamp.toISOString() : null },
        ],
        ownedWorkoutTemplates: [
          {
            id: own.template.id,
            folderId: own.folder.id,
            archivedAt: own.revoked ? stamp.toISOString() : null,
          },
        ],
        ownedPrograms: [
          { id: own.ownedProgram.id, status: own.revoked ? 'ARCHIVED' : 'PUBLISHED' },
        ],
        ownedProgramVersions: [
          {
            id: own.ownedVersion.id,
            programId: own.ownedProgram.id,
            version: 1,
            status: 'PUBLISHED',
            publishedAt: stamp.toISOString(),
          },
        ],
      });
      for (const secret of [
        foreign.marker,
        foreign.subject.id,
        foreign.trainer.id,
        foreign.workout.id,
        foreign.assignment.id,
        foreign.measurement.id,
        foreign.notification.id,
        foreign.trainerProfile.id,
        foreign.application.id,
        foreign.ownedExercise.id,
        foreign.folder.id,
        foreign.template.id,
        foreign.ownedProgram.id,
        foreign.ownedVersion.id,
        own.exercise.id,
        own.program.id,
        own.version.id,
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
        'approvedById',
        'revokedById',
        'reviewerId',
        'applicantNote',
        'reviewReason',
        'revokeReason',
        'copiedFromExerciseId',
        'omitted-',
      ])
        expect(json).not.toContain(secret);
    }
    expect(await prisma.workout.count({ where: { id: { in: workoutIds } } })).toBe(2);
  });

  it('does not export shared or assigned library content or a trainer roster', async () => {
    const relationship = await prisma.trainerAthleteRelationship.create({
      data: {
        trainerId: first.subject.id,
        athleteId: second.subject.id,
        initiatedById: first.subject.id,
        status: 'ACTIVE',
        respondedAt: stamp,
      },
      select: { id: true },
    });
    try {
      const assignment = await prisma.trainingProgramAssignment.create({
        data: {
          versionId: first.ownedVersion.id,
          trainerAthleteId: relationship.id,
          athleteId: second.subject.id,
          assignedById: first.subject.id,
        },
        select: { id: true },
      });
      try {
        const share = await prisma.workoutTemplateShare.create({
          data: {
            templateId: first.template.id,
            relationshipId: relationship.id,
            trainerId: first.subject.id,
            athleteId: second.subject.id,
            revision: 'a'.repeat(64),
          },
          select: { id: true },
        });
        try {
          const exerciseAssignment = await prisma.exerciseAthleteAssignment.create({
            data: {
              exerciseId: first.ownedExercise.id,
              athleteId: second.subject.id,
              assignedById: first.subject.id,
            },
            select: { id: true },
          });
          try {
            const trainerJson = await collectSyntheticSubjectExport(first.subject);
            const athleteJson = await collectSyntheticSubjectExport(second.subject);
            for (const foreignRef of [
              relationship.id,
              assignment.id,
              share.id,
              exerciseAssignment.id,
              second.subject.id,
              second.workout.id,
            ])
              expect(trainerJson).not.toContain(foreignRef);
            for (const foreignRef of [
              first.subject.id,
              first.ownedExercise.id,
              first.template.id,
              first.folder.id,
              first.ownedProgram.id,
              first.ownedVersion.id,
              share.id,
              exerciseAssignment.id,
            ])
              expect(athleteJson).not.toContain(foreignRef);
            expect(JSON.parse(athleteJson)).toMatchObject({
              counts: { relationships: 2, assignments: 2, ownedWorkoutTemplates: 1 },
              relationships: expect.arrayContaining([
                {
                  id: relationship.id,
                  status: 'ACTIVE',
                  respondedAt: stamp.toISOString(),
                  endedAt: null,
                  createdAt: expect.any(String),
                  updatedAt: expect.any(String),
                },
              ]),
              assignments: expect.arrayContaining([
                expect.objectContaining({ id: assignment.id, trainerAthleteId: relationship.id }),
              ]),
            });
          } finally {
            await prisma.exerciseAthleteAssignment.delete({ where: { id: exerciseAssignment.id } });
          }
        } finally {
          await prisma.workoutTemplateShare.delete({ where: { id: share.id } });
        }
      } finally {
        await prisma.trainingProgramAssignment.delete({ where: { id: assignment.id } });
      }
    } finally {
      await prisma.trainerAthleteRelationship.delete({ where: { id: relationship.id } });
    }
  });

  it('retains a pending applicant without inventing a trainer facet or library', async () => {
    const subject = await prisma.user.create({
      data: {
        email: subjectEmail('pending-applicant'),
        passwordHash: 'synthetic-pending-applicant-credential',
        role: 'ATHLETE',
      },
      select: { id: true, email: true },
    });
    try {
      const application = await prisma.trainerApplication.create({
        data: { userId: subject.id, applicantNote: 'omitted-pending-applicant-note' },
        select: { id: true },
      });
      const json = await collectSyntheticSubjectExport(subject);
      expect(JSON.parse(json)).toMatchObject({
        complete: false,
        account: { id: subject.id, role: 'ATHLETE', trainerProfile: null },
        counts: {
          trainerApplications: 1,
          ownedExercises: 0,
          ownedTemplateFolders: 0,
          ownedWorkoutTemplates: 0,
          ownedPrograms: 0,
          ownedProgramVersions: 0,
        },
        trainerApplications: [
          { id: application.id, status: 'PENDING', reviewedAt: null, revokedAt: null },
        ],
        ownedExercises: [],
        ownedTemplateFolders: [],
        ownedWorkoutTemplates: [],
        ownedPrograms: [],
        ownedProgramVersions: [],
      });
      expect(json).not.toContain('omitted-pending-applicant-note');
      expect(json).not.toContain('synthetic-pending-applicant-credential');
    } finally {
      await prisma.trainerApplication.deleteMany({ where: { userId: subject.id } });
      await prisma.user.delete({ where: { id: subject.id } });
    }
  });

  it('fails closed when owned library metadata exceeds the collection limit', async () => {
    const rows = Array.from({ length: SUBJECT_EXPORT_ROW_LIMIT }, (_, sortOrder) => ({
      id: randomUUID(),
      ownerId: first.subject.id,
      name: 'synthetic archived folder',
      sortOrder,
      archivedAt: stamp,
    }));
    await prisma.templateFolder.createMany({ data: rows });
    try {
      await expect(collectSyntheticSubjectExport(first.subject)).rejects.toThrow('section-limit');
    } finally {
      await prisma.templateFolder.deleteMany({
        where: { id: { in: rows.map((row) => row.id) }, ownerId: first.subject.id },
      });
    }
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
