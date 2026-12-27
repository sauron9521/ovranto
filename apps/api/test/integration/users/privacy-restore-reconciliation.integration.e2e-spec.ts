import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  AuthenticationStorage,
  type EmailTokenRecord,
  type RefreshTokenRecord,
  type SessionRecord,
} from '@nestjs/authentication';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import type { AppEnv } from '#common/config/env.schema';
import { deriveAccountCapabilities } from '#core/accounts/public-api';
import type { Prisma } from '#prisma/client';
import { PrismaService } from '../../../src/infra/database/index.js';
import { UsersRepository } from '../../../src/core/accounts/repositories/users.repository.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { TrainerAthletesRepository } from '../../../src/core/trainer-athlete-relationships/repositories/trainer-athletes.repository.js';
import {
  fullRelationshipReadWhere,
  trainerRelationshipReadWhere,
} from '../../../src/core/trainer-athlete-relationships/policies/trainer-athlete-read.policy.js';
import { WorkoutSetsRepository } from '../../../src/core/workouts/repositories/workout-sets.repository.js';
import {
  assertWorkoutAthlete,
  ownedWorkoutReadWhere,
} from '../../../src/core/workouts/policies/workout-access.policy.js';
import { startPrivacyRestoreFixture } from '../../support/privacy-restore-fixture.js';

const credentialId = () => randomBytes(32).toString('hex');
const fixtureEmail = () => 'privacy-restore-fixture-' + randomUUID() + '@example.test';

function connect(url: string) {
  return new PrismaService(
    new ConfigService<AppEnv, true>({ DATABASE_URL: url, DATABASE_POOL_MAX: 2 }),
  );
}

function stores(db: PrismaService) {
  const storage = new AuthenticationStorage();
  return {
    sessions: new PrismaSessionStore(db, storage),
    tokens: new PrismaTokenStore(db, storage),
  };
}

async function seedSubject(
  db: PrismaService,
  trainerId: string,
  versionId: string,
  templateId: string,
  exerciseId: string,
) {
  const avatarKey = randomUUID() + '.png';
  const user = await db.user.create({
    data: {
      email: fixtureEmail(),
      passwordHash: 'synthetic-not-a-real-credential',
      profile: { create: { avatarKey, avatarUrl: 'https://example.test/' + avatarKey } },
      accountDeletionRequest: { create: {} },
    },
    select: { id: true, email: true },
  });
  const now = new Date();
  const relationship = await db.trainerAthleteRelationship.create({
    data: {
      trainerId,
      athleteId: user.id,
      initiatedById: trainerId,
      status: 'ACTIVE',
      respondedAt: now,
    },
  });
  const assignment = await db.trainingProgramAssignment.create({
    data: {
      versionId,
      trainerAthleteId: relationship.id,
      athleteId: user.id,
      assignedById: trainerId,
    },
  });
  const share = await db.workoutTemplateShare.create({
    data: {
      templateId,
      trainerId,
      athleteId: user.id,
      relationshipId: relationship.id,
      revision: 'a'.repeat(64),
    },
  });
  const workout = await db.workout.create({
    data: {
      athleteId: user.id,
      createdById: user.id,
      title: 'Synthetic workout',
      status: 'IN_PROGRESS',
      exercises: {
        create: {
          exerciseId,
          exerciseNameSnapshot: 'Synthetic exercise',
          exerciseTypeSnapshot: 'STRENGTH',
          sets: { create: { setNumber: 1, plannedReps: 8 } },
        },
      },
    },
    include: { exercises: { include: { sets: true } } },
  });
  const set = workout.exercises[0]!.sets[0]!;
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000);
  const session: SessionRecord = {
    id: credentialId(),
    userId: user.id,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
  };
  const refresh: RefreshTokenRecord = {
    id: credentialId(),
    familyId: credentialId(),
    userId: user.id,
    createdAt: now,
    expiresAt,
    familyExpiresAt: new Date(now.getTime() + 2 * 60 * 60 * 1000),
  };
  const emailToken: EmailTokenRecord = {
    id: credentialId(),
    userId: user.id,
    email: user.email,
    purpose: 'password-reset',
    createdAt: now,
    expiresAt,
  };
  const { sessions, tokens } = stores(db);
  await sessions.createSession(session);
  await tokens.saveRefreshToken(refresh);
  await tokens.saveEmailToken(emailToken);
  return {
    ...user,
    trainerId,
    relationshipId: relationship.id,
    assignmentId: assignment.id,
    shareId: share.id,
    workoutId: workout.id,
    setId: set.id,
    revision: set.revision,
    avatarKey,
    session,
    refresh,
    emailToken,
  };
}

type Subject = Awaited<ReturnType<typeof seedSubject>>;

/** Read every fixture-owned scope this rehearsal changes. No output contains real account data. */
async function state(db: Prisma.TransactionClient, subject: Subject) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: subject.id, email: subject.email, role: 'ATHLETE' },
    select: {
      status: true,
      deletedAt: true,
      authInvalidatedAt: true,
      profile: { select: { avatarKey: true, avatarUrl: true } },
    },
  });
  const relationship = await db.trainerAthleteRelationship.findUniqueOrThrow({
    where: { id: subject.relationshipId, athleteId: subject.id, trainerId: subject.trainerId },
    select: { status: true, endedAt: true, endedById: true },
  });
  const assignment = await db.trainingProgramAssignment.findUniqueOrThrow({
    where: {
      id: subject.assignmentId,
      athleteId: subject.id,
      trainerAthleteId: subject.relationshipId,
    },
    select: { status: true, endedAt: true, endedById: true },
  });
  const share = await db.workoutTemplateShare.findUniqueOrThrow({
    where: {
      id: subject.shareId,
      athleteId: subject.id,
      trainerId: subject.trainerId,
      relationshipId: subject.relationshipId,
    },
    select: { revokedAt: true, revokedById: true },
  });
  const sessions = await db.session.findMany({
    where: { userId: subject.id },
    select: { id: true },
  });
  const families = await db.refreshTokenFamily.findMany({
    where: { userId: subject.id },
    select: { id: true, revokedAt: true },
  });
  const refresh = await db.refreshToken.findMany({
    where: { userId: subject.id },
    select: { id: true, revoked: true },
  });
  const emails = await db.emailToken.findMany({
    where: { userId: subject.id },
    select: { id: true },
  });
  return { user, relationship, assignment, share, sessions, families, refresh, emails };
}

type ScopeState = Awaited<ReturnType<typeof state>>;
type Evidence = Readonly<{
  backupSha256: string;
  subjectId: string;
  relationshipId: string;
  assignmentId: string;
  shareId: string;
  revokedAt: string;
}>;

/**
 * Only this fixture's predeclared identity and archive are accepted. This is
 * NOT a durable ledger, general deletion executor or production procedure.
 * The receipt is retained in test memory independently of the database dump.
 */
async function reconcile(
  db: PrismaService,
  database: string,
  subject: Subject,
  input: unknown,
  evidence: Evidence,
  before: ScopeState,
  after?: ScopeState,
) {
  if (!isDeepStrictEqual(input, evidence)) throw new Error('synthetic evidence mismatch');
  const date = new Date(evidence.revokedAt);
  return db.$transaction(async (tx) => {
    const [identity] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (
      identity?.name !== database ||
      !['privacy_restore_source_test', 'privacy_restore_target_test'].includes(database) ||
      !/^privacy-restore-fixture-[a-f0-9-]{36}@example\.test$/.test(subject.email) ||
      (await tx.user.count()) !== 3 ||
      subject.id !== evidence.subjectId ||
      subject.relationshipId !== evidence.relationshipId ||
      subject.assignmentId !== evidence.assignmentId ||
      subject.shareId !== evidence.shareId
    )
      throw new Error('synthetic fixture scope mismatch');

    const current = await state(tx, subject);
    if (after && isDeepStrictEqual(current, after)) return 'already-reconciled';
    if (!isDeepStrictEqual(current, before)) throw new Error('synthetic pre-state mismatch');

    await tx.user.update({
      where: { id: subject.id },
      data: { status: 'SUSPENDED', deletedAt: date, authInvalidatedAt: date },
    });
    await tx.profile.update({
      where: { userId: subject.id },
      data: { avatarKey: null, avatarUrl: null },
    });
    await tx.session.deleteMany({ where: { userId: subject.id } });
    await tx.refreshTokenFamily.updateMany({
      where: { userId: subject.id },
      data: { revokedAt: date },
    });
    await tx.refreshToken.updateMany({ where: { userId: subject.id }, data: { revoked: true } });
    await tx.emailToken.deleteMany({ where: { userId: subject.id } });
    await tx.trainerAthleteRelationship.update({
      where: { id: subject.relationshipId },
      data: { status: 'TERMINATED', endedAt: date, endedById: subject.id },
    });
    await tx.trainingProgramAssignment.update({
      where: { id: subject.assignmentId },
      data: { status: 'TERMINATED', endedAt: date, endedById: subject.id },
    });
    await tx.workoutTemplateShare.update({
      where: { id: subject.shareId },
      data: { revokedAt: date, revokedById: subject.id },
    });
    return 'applied';
  });
}

async function assertActive(db: PrismaService, subject: Subject) {
  const { sessions, tokens } = stores(db);
  expect(await sessions.getSession(subject.session.id)).toMatchObject({ userId: subject.id });
  expect(await tokens.getRefreshToken(subject.refresh.id)).toMatchObject({ userId: subject.id });
  expect(await tokens.isRefreshTokenFamilyRevoked(subject.refresh.familyId)).toBe(false);
  expect(await db.emailToken.count({ where: { id: subject.emailToken.id } })).toBe(1);
  expect(
    await new TrainerAthletesRepository(db).findById(
      subject.relationshipId,
      fullRelationshipReadWhere(subject.trainerId, true),
    ),
  ).toMatchObject({ athlete: { email: subject.email }, status: 'ACTIVE' });
  expect(
    await db.workout.findFirst({
      where: { id: subject.workoutId, ...ownedWorkoutReadWhere(subject.id) },
    }),
  ).not.toBeNull();
}

function writeSet(db: PrismaService, subject: Subject) {
  return new WorkoutSetsRepository(db).updateSet(
    subject.setId,
    { status: 'COMPLETED', actualReps: 8, completedAt: new Date() },
    {
      workoutId: subject.workoutId,
      athleteId: subject.id,
      expectedRevision: subject.revision,
      authorize: async (tx) => {
        const snapshot = await new UsersRepository(db).findCapabilitySnapshotForWrite(
          tx,
          subject.id,
        );
        if (!snapshot) throw new NotFoundException('User not found');
        assertWorkoutAthlete(deriveAccountCapabilities(snapshot));
      },
    },
  );
}

async function assertRevoked(db: PrismaService, subject: Subject, date: Date) {
  const { sessions, tokens } = stores(db);
  expect(await sessions.getSession(subject.session.id)).toBeUndefined();
  expect(await sessions.listUserSessions(subject.id)).toEqual([]);
  expect(await tokens.getRefreshToken(subject.refresh.id)).toBeUndefined();
  expect(await tokens.isRefreshTokenFamilyRevoked(subject.refresh.familyId)).toBe(true);
  expect(await tokens.consumeEmailToken(subject.emailToken.id, 'password-reset')).toBeUndefined();
  await expect(
    sessions.createSession({ ...subject.session, id: credentialId() }),
  ).rejects.toBeInstanceOf(UnauthorizedException);
  await expect(
    tokens.saveRefreshToken({ ...subject.refresh, id: credentialId() }),
  ).rejects.toBeInstanceOf(UnauthorizedException);
  const repo = new TrainerAthletesRepository(db);
  expect(
    await repo.findById(subject.relationshipId, fullRelationshipReadWhere(subject.trainerId, true)),
  ).toBeNull();
  const history = await repo.findRestrictedById(
    subject.relationshipId,
    trainerRelationshipReadWhere(subject.trainerId),
  );
  expect(history).toMatchObject({ status: 'TERMINATED', athlete: { id: subject.id } });
  expect(history).not.toHaveProperty('athlete.email');
  expect(
    await db.workout.findFirst({
      where: { id: subject.workoutId, ...ownedWorkoutReadWhere(subject.id) },
    }),
  ).toBeNull();
  await expect(writeSet(db, subject)).rejects.toBeInstanceOf(NotFoundException);
  expect(await db.workoutSet.findUniqueOrThrow({ where: { id: subject.setId } })).toMatchObject({
    revision: subject.revision,
    status: 'PENDING',
    actualReps: null,
  });
  expect(await state(db, subject)).toMatchObject({
    user: {
      status: 'SUSPENDED',
      deletedAt: date,
      authInvalidatedAt: date,
      profile: { avatarKey: null, avatarUrl: null },
    },
    relationship: { status: 'TERMINATED', endedAt: date, endedById: subject.id },
    assignment: { status: 'TERMINATED', endedAt: date, endedById: subject.id },
    share: { revokedAt: date, revokedById: subject.id },
    sessions: [],
    emails: [],
    families: [{ id: subject.refresh.familyId, revokedAt: date }],
    refresh: [{ id: subject.refresh.id, revoked: true }],
  });
  expect(await db.accountDeletionRequest.count({ where: { userId: subject.id } })).toBe(1);
}

describe.skipIf(process.env.OVRANTO_PRIVACY_RESTORE_REHEARSAL !== '1')(
  'Synthetic privacy revocation reconciliation after PostgreSQL restore',
  () => {
    it('denies resurrected scope only after bound evidence is reconciled, preserving foreign access', async () => {
      const fixture = await startPrivacyRestoreFixture();
      const db = connect(fixture.sourceUrl);
      let target: PrismaService | undefined;
      try {
        const trainer = await db.user.create({
          data: { email: fixtureEmail(), passwordHash: 'synthetic', role: 'TRAINER' },
        });
        const program = await db.trainingProgram.create({
          data: { trainerId: trainer.id, status: 'PUBLISHED' },
        });
        const version = await db.trainingProgramVersion.create({
          data: {
            programId: program.id,
            title: 'Synthetic program',
            version: 1,
            status: 'PUBLISHED',
            publishedAt: new Date(),
          },
        });
        const template = await db.workoutTemplate.create({
          data: { ownerId: trainer.id, title: 'Synthetic template', sortOrder: 0 },
        });
        const exercise = await db.exercise.create({
          data: { name: 'Synthetic exercise', source: 'GLOBAL' },
        });
        const subject = await seedSubject(db, trainer.id, version.id, template.id, exercise.id);
        const foreign = await seedSubject(db, trainer.id, version.id, template.id, exercise.id);
        await assertActive(db, subject);
        await assertActive(db, foreign);
        const before = await state(db, subject);
        const foreignBefore = await state(db, foreign);
        const backupSha256 = await fixture.backup();
        const evidence = Object.freeze({
          backupSha256,
          subjectId: subject.id,
          relationshipId: subject.relationshipId,
          assignmentId: subject.assignmentId,
          shareId: subject.shareId,
          revokedAt: new Date().toISOString(),
        });
        expect(
          await reconcile(db, fixture.sourceDatabase, subject, evidence, evidence, before),
        ).toBe('applied');
        const date = new Date(evidence.revokedAt);
        await assertRevoked(db, subject, date);
        const after = await state(db, subject);
        expect(await state(db, foreign)).toEqual(foreignBefore);

        await expect(fixture.restore('0'.repeat(64))).rejects.toThrow('archive digest mismatch');
        await fixture.restore(evidence.backupSha256);
        target = connect(fixture.targetUrl);
        // Old credentials really did return with the dump; keep the target isolated.
        await assertActive(target, subject);
        expect(await state(target, subject)).toEqual(before);
        for (const invalid of [
          undefined,
          { ...evidence, backupSha256: '0'.repeat(64) },
          { ...evidence, subjectId: foreign.id },
        ]) {
          await expect(
            reconcile(target, fixture.targetDatabase, subject, invalid, evidence, before, after),
          ).rejects.toThrow('synthetic evidence mismatch');
        }
        expect(await state(target, subject)).toEqual(before);
        await target.profile.update({ where: { userId: subject.id }, data: { avatarKey: null } });
        await expect(
          reconcile(target, fixture.targetDatabase, subject, evidence, evidence, before, after),
        ).rejects.toThrow('synthetic pre-state mismatch');
        await assertActive(target, subject);
        await target.profile.update({
          where: { userId: subject.id },
          data: { avatarKey: subject.avatarKey },
        });

        expect(
          await reconcile(
            target,
            fixture.targetDatabase,
            subject,
            evidence,
            evidence,
            before,
            after,
          ),
        ).toBe('applied');
        expect(
          await reconcile(
            target,
            fixture.targetDatabase,
            subject,
            evidence,
            evidence,
            before,
            after,
          ),
        ).toBe('already-reconciled');
        expect(await state(target, subject)).toEqual(after);
        await assertRevoked(target, subject, date);
        expect(await state(target, foreign)).toEqual(foreignBefore);
        await assertActive(target, foreign);
        expect(await writeSet(target, foreign)).toMatchObject({
          revision: foreign.revision + 1,
          actualReps: 8,
          status: 'COMPLETED',
        });
        expect(await state(db, subject)).toEqual(after);
        expect(await state(db, foreign)).toEqual(foreignBefore);
      } finally {
        try {
          await Promise.all([db.$disconnect(), target?.$disconnect()]);
        } finally {
          await fixture.close();
        }
      }
    }, 180_000);
  },
);
