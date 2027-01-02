import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '#prisma/client';
import { z } from 'zod';

/**
 * Synthetic data-rights collection rehearsal only. Not an application service,
 * authentication mechanism, public API, operator authorization, or delivery tool.
 * This file is excluded from the production build; never collect real cases here.
 */
export const SUBJECT_EXPORT_ROW_LIMIT = 1_000;
export const SUBJECT_EXPORT_MAX_JSON_BYTES = 2_000_000;
const take = SUBJECT_EXPORT_ROW_LIMIT + 1;

type Coverage =
  | 'projected'
  | 'pending-content-rights'
  | 'pending-protected-inventory'
  | 'excluded-secret-or-internal'
  | 'reference-catalog';

/** Every current Prisma model has a disposition; projected means LIMITED fields. */
export const subjectExportModelCoverage = {
  AccountDeletionRequest: 'projected',
  AdminAccountStatusAudit: 'pending-protected-inventory',
  AdminMembership: 'excluded-secret-or-internal',
  AdminMembershipAudit: 'pending-protected-inventory',
  AdminMembershipBootstrapReceipt: 'excluded-secret-or-internal',
  BodyMeasurement: 'projected',
  EmailToken: 'excluded-secret-or-internal',
  Equipment: 'reference-catalog',
  EquipmentTranslation: 'reference-catalog',
  Exercise: 'projected',
  ExerciseAthleteAssignment: 'pending-protected-inventory',
  ExerciseEquipment: 'reference-catalog',
  ExerciseMuscleGroup: 'reference-catalog',
  ExerciseTrainerAccess: 'pending-protected-inventory',
  ExerciseTranslation: 'reference-catalog',
  MfaAuthenticator: 'excluded-secret-or-internal',
  MfaFailure: 'pending-protected-inventory',
  MfaLifecycleAudit: 'pending-protected-inventory',
  MfaRecoveryCode: 'excluded-secret-or-internal',
  MuscleGroup: 'reference-catalog',
  MuscleGroupTranslation: 'reference-catalog',
  Notification: 'projected',
  NotificationDelivery: 'excluded-secret-or-internal',
  NotificationPreference: 'projected',
  NotificationSettings: 'projected',
  OutboxEvent: 'excluded-secret-or-internal',
  Profile: 'projected',
  RefreshToken: 'excluded-secret-or-internal',
  RefreshTokenFamily: 'excluded-secret-or-internal',
  Session: 'excluded-secret-or-internal',
  TemplateFolder: 'projected',
  TrainerApplication: 'projected',
  TrainerAthleteRelationship: 'projected',
  TrainerProfile: 'projected',
  TrainingProgram: 'projected',
  TrainingProgramAssignment: 'projected',
  TrainingProgramExercise: 'pending-content-rights',
  TrainingProgramSet: 'pending-content-rights',
  TrainingProgramVersion: 'projected',
  TrainingProgramWorkout: 'pending-content-rights',
  User: 'projected',
  Workout: 'projected',
  WorkoutExercise: 'projected',
  WorkoutSet: 'projected',
  WorkoutTemplate: 'projected',
  WorkoutTemplateApplication: 'pending-protected-inventory',
  WorkoutTemplateExercise: 'pending-content-rights',
  WorkoutTemplateSet: 'pending-content-rights',
  WorkoutTemplateShare: 'pending-content-rights',
} as const satisfies Record<Prisma.ModelName, Coverage>;

type Failure =
  | 'unsafe-environment'
  | 'subject-not-eligible'
  | 'section-limit'
  | 'scope-integrity'
  | 'size-limit'
  | 'collection-failed';

export class SubjectExportCandidateError extends Error {
  constructor(readonly code: Failure) {
    super(code);
    this.name = 'SubjectExportCandidateError';
  }
}

function stop(code: Failure): never {
  throw new SubjectExportCandidateError(code);
}

function bounded<T>(rows: T[]): T[] {
  if (rows.length > SUBJECT_EXPORT_ROW_LIMIT) stop('section-limit');
  return rows;
}

/** Deliberately reject arbitrary URLs/options and never echo a connection string. */
export function subjectExportTestDatabase(env: NodeJS.ProcessEnv) {
  const connectionString = env.TEST_DATABASE_URL;
  if (env.NODE_ENV !== 'test' || !connectionString || env.DATABASE_URL !== connectionString)
    stop('unsafe-environment');

  try {
    const url = new URL(connectionString);
    const database = decodeURIComponent(url.pathname.slice(1));
    if (
      url.protocol !== 'postgresql:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^[a-zA-Z0-9_]+_test$/.test(database) ||
      url.hash ||
      Array.from(url.searchParams.entries()).some(
        ([key, value]) => key !== 'schema' || value !== 'public',
      ) ||
      url.searchParams.getAll('schema').length > 1
    )
      stop('unsafe-environment');
    return { connectionString, database };
  } catch {
    return stop('unsafe-environment');
  }
}

export const syntheticSubjectIdentitySchema = z.strictObject({
  id: z.uuid(),
  email: z.string().regex(/^privacy-export-fixture-[a-z0-9-]+@example\.test$/),
});

/**
 * One bounded repeatable-read, database-enforced read-only snapshot. Identity
 * pairing is only a synthetic-fixture fence, not a substitute for real
 * authorization. No DB output, persistence, network delivery or export route.
 */
export async function collectSyntheticSubjectExport(identity: unknown): Promise<string> {
  const { connectionString, database } = subjectExportTestDatabase(process.env);
  const parsed = syntheticSubjectIdentitySchema.safeParse(identity);
  if (!parsed.success) stop('subject-not-eligible');
  const { id, email } = parsed.data;
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
        await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
        const [snapshot] = await tx.$queryRaw<
          {
            database: string;
            readOnly: string;
            isolation: string;
            capturedAt: Date;
          }[]
        >`SELECT current_database() AS database,
        current_setting('transaction_read_only') AS "readOnly",
        current_setting('transaction_isolation') AS isolation,
        transaction_timestamp() AS "capturedAt"`;
        if (
          snapshot?.database !== database ||
          snapshot.readOnly !== 'on' ||
          snapshot.isolation !== 'repeatable read'
        )
          stop('unsafe-environment');

        const account = await tx.user.findFirst({
          where: { id, email, role: 'ATHLETE', status: 'ACTIVE', deletedAt: null },
          select: {
            id: true,
            email: true,
            emailVerified: true,
            role: true,
            status: true,
            preferredLocale: true,
            autoRestTimer: true,
            restDurationSeconds: true,
            createdAt: true,
            updatedAt: true,
            profile: {
              select: {
                id: true,
                name: true,
                firstName: true,
                lastName: true,
                displayName: true,
                timezone: true,
                birthday: true,
                heightCm: true,
                weightKg: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            trainerProfile: {
              select: {
                id: true,
                isActive: true,
                approvedAt: true,
                revokedAt: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            notificationSettings: {
              select: {
                quietHoursEnabled: true,
                quietStartMinute: true,
                quietEndMinute: true,
                reminderLeadMinutes: true,
              },
            },
            accountDeletionRequest: { select: { id: true, requestedAt: true } },
          },
        });
        if (!account) stop('subject-not-eligible');

        const measurements = bounded(
          await tx.bodyMeasurement.findMany({
            where: { userId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              weightKg: true,
              bodyFatPct: true,
              chestCm: true,
              waistCm: true,
              hipsCm: true,
              armCm: true,
              thighCm: true,
              measuredAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const relationships = bounded(
          await tx.trainerAthleteRelationship.findMany({
            where: { athleteId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              status: true,
              respondedAt: true,
              endedAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const assignments = bounded(
          await tx.trainingProgramAssignment.findMany({
            where: { athleteId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              trainerAthleteId: true,
              status: true,
              assignedAt: true,
              startedAt: true,
              completedAt: true,
              endedAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const workouts = bounded(
          await tx.workout.findMany({
            where: { athleteId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              status: true,
              scheduledAt: true,
              startedAt: true,
              completedAt: true,
              programAssignmentId: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const workoutExercises = bounded(
          await tx.workoutExercise.findMany({
            where: { workout: { athleteId: id } },
            orderBy: [{ workoutId: 'asc' }, { sortOrder: 'asc' }],
            take,
            select: {
              id: true,
              workoutId: true,
              exerciseNameSnapshot: true,
              exerciseTypeSnapshot: true,
              sortOrder: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const workoutSets = bounded(
          await tx.workoutSet.findMany({
            where: { workoutExercise: { workout: { athleteId: id } } },
            orderBy: [{ workoutExerciseId: 'asc' }, { setNumber: 'asc' }],
            take,
            select: {
              id: true,
              workoutExerciseId: true,
              setNumber: true,
              setType: true,
              status: true,
              actualReps: true,
              actualWeightKg: true,
              actualDurationSeconds: true,
              actualDistanceMeters: true,
              rpe: true,
              rir: true,
              completedAt: true,
              createdAt: true,
              updatedAt: true,
              revision: true,
            },
          }),
        );
        const notificationPreferences = bounded(
          await tx.notificationPreference.findMany({
            where: { userId: id },
            orderBy: [{ category: 'asc' }, { channel: 'asc' }],
            take,
            select: { category: true, channel: true, enabled: true, consentedAt: true },
          }),
        );
        const notifications = bounded(
          await tx.notification.findMany({
            where: { recipientId: id, scope: 'USER' },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              category: true,
              type: true,
              createdAt: true,
              readAt: true,
              expiresAt: true,
            },
          }),
        );

        // The trainer facet is additive to the ordinary ATHLETE account. Its
        // presence or state never expands this subject's access to a roster.
        const trainerApplications = bounded(
          await tx.trainerApplication.findMany({
            where: { userId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              status: true,
              reviewedAt: true,
              revokedAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        // Owner-only library metadata, not content or shared/assigned access.
        // Include historical/archived ownership even if the trainer facet was
        // revoked. Never traverse an exercise copy's source, template share,
        // assigned version, athlete roster or nested prescription.
        const ownedExercises = bounded(
          await tx.exercise.findMany({
            where: { createdById: id, source: { in: ['ATHLETE_CUSTOM', 'TRAINER_CUSTOM'] } },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              source: true,
              visibility: true,
              exerciseType: true,
              isArchived: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const ownedTemplateFolders = bounded(
          await tx.templateFolder.findMany({
            where: { ownerId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              sortOrder: true,
              archivedAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const ownedWorkoutTemplates = bounded(
          await tx.workoutTemplate.findMany({
            where: { ownerId: id },
            orderBy: { id: 'asc' },
            take,
            select: {
              id: true,
              folderId: true,
              sortOrder: true,
              archivedAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );
        const ownedPrograms = bounded(
          await tx.trainingProgram.findMany({
            where: { trainerId: id },
            orderBy: { id: 'asc' },
            take,
            select: { id: true, status: true, createdAt: true, updatedAt: true },
          }),
        );
        const ownedProgramVersions = bounded(
          await tx.trainingProgramVersion.findMany({
            where: { program: { trainerId: id } },
            orderBy: [{ programId: 'asc' }, { version: 'asc' }],
            take,
            select: {
              id: true,
              programId: true,
              version: true,
              status: true,
              publishedAt: true,
              createdAt: true,
              updatedAt: true,
            },
          }),
        );

        // Independently fence foreign or inconsistent links even if they exist in the DB.
        const relationshipIds = new Set(relationships.map((row) => row.id));
        const assignmentIds = new Set(assignments.map((row) => row.id));
        const workoutIds = new Set(workouts.map((row) => row.id));
        const exerciseIds = new Set(workoutExercises.map((row) => row.id));
        const folderIds = new Set(ownedTemplateFolders.map((row) => row.id));
        const programIds = new Set(ownedPrograms.map((row) => row.id));
        if (
          assignments.some((row) => !relationshipIds.has(row.trainerAthleteId)) ||
          workouts.some(
            (row) =>
              row.programAssignmentId !== null && !assignmentIds.has(row.programAssignmentId),
          ) ||
          workoutExercises.some((row) => !workoutIds.has(row.workoutId)) ||
          workoutSets.some((row) => !exerciseIds.has(row.workoutExerciseId)) ||
          ownedWorkoutTemplates.some(
            (row) => row.folderId !== null && !folderIds.has(row.folderId),
          ) ||
          ownedProgramVersions.some((row) => !programIds.has(row.programId))
        )
          stop('scope-integrity');

        const sections = {
          measurements,
          relationships,
          assignments,
          workouts,
          workoutExercises,
          workoutSets,
          notificationPreferences,
          notifications,
          trainerApplications,
          ownedExercises,
          ownedTemplateFolders,
          ownedWorkoutTemplates,
          ownedPrograms,
          ownedProgramVersions,
        };
        const json = JSON.stringify({
          format: 'ovranto-synthetic-subject-export-candidate',
          version: 2,
          complete: false,
          snapshotAt: snapshot.capturedAt,
          coverage: subjectExportModelCoverage,
          account,
          counts: Object.fromEntries(
            Object.entries(sections).map(([key, rows]) => [key, rows.length]),
          ),
          ...sections,
        });
        if (Buffer.byteLength(json, 'utf8') > SUBJECT_EXPORT_MAX_JSON_BYTES) stop('size-limit');
        return json;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 2000,
        timeout: 15000,
      },
    );
  } catch (error) {
    if (error instanceof SubjectExportCandidateError) throw error;
    return stop('collection-failed');
  } finally {
    // Best-effort close without leaking connection details or replacing the result.
    await prisma.$disconnect().catch(() => undefined);
  }
}
