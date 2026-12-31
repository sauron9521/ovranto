import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';

import { ConfigModule } from '@nestjs/config';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';

import request from 'supertest';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { TrainerAthletesRepository } from '../../../src/core/trainer-athlete-relationships/repositories/trainer-athletes.repository.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { compareAuthorizationResponses } from '../../integration/auth/authorization-http-parity.js';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('TrainerAthletes (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let passwordHasher: PasswordHasher;

  type TestUser = {
    id: string;
    email: string;
  };

  let trainerOne: TestUser;
  let trainerTwo: TestUser;
  let athleteOne: TestUser;
  let athleteTwo: TestUser;
  let outsider: TestUser;

  let trainerOneCookie: string;
  let trainerTwoCookie: string;
  let athleteOneCookie: string;
  let athleteTwoCookie: string;
  let outsiderCookie: string;

  let trainerInitiatedRelationshipId: string;
  let athleteInitiatedRelationshipId: string;
  let declinedRelationshipId: string;

  const userIds: string[] = [];

  const password = 'StrongPassword123!';

  function extractSessionCookie(header: string | string[] | undefined): string {
    const cookies = Array.isArray(header) ? header : header ? [header] : [];

    const cookie = cookies
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='));

    if (!cookie) {
      throw new Error('Session cookie was not set.');
    }

    return cookie;
  }

  async function login(email: string): Promise<string> {
    const response = await request(app!.getHttpServer()).post('/auth/login').send({
      email,
      password,
    });

    expect(response.status).toBe(200);

    return extractSessionCookie(response.headers['set-cookie']);
  }

  async function createUser(email: string, role: 'TRAINER' | 'ATHLETE'): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await passwordHasher.hash(password),
        role,
      },
      select: {
        id: true,
        email: true,
      },
    });

    userIds.push(user.id);

    return user;
  }

  beforeAll(async () => {
    // Never allow these tests to connect to the development database.
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error(
        'Relationship authorization rehearsal requires disposable loopback PostgreSQL',
      );

    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());

    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());

    await app.init();

    prisma = app.get(PrismaService);
    passwordHasher = app.get(PasswordHasher);

    trainerOne = await createUser(`trainer-one-${randomUUID()}@example.com`, 'TRAINER');

    trainerTwo = await createUser(`trainer-two-${randomUUID()}@example.com`, 'TRAINER');

    athleteOne = await createUser(`athlete-one-${randomUUID()}@example.com`, 'ATHLETE');

    athleteTwo = await createUser(`athlete-two-${randomUUID()}@example.com`, 'ATHLETE');

    outsider = await createUser(`outsider-${randomUUID()}@example.com`, 'ATHLETE');

    trainerOneCookie = await login(trainerOne.email);
    trainerTwoCookie = await login(trainerTwo.email);
    athleteOneCookie = await login(athleteOne.email);
    athleteTwoCookie = await login(athleteTwo.email);
    outsiderCookie = await login(outsider.email);
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && userIds.length > 0) {
        // Remove relationship history before deleting referenced users.
        await prisma.trainerAthleteRelationship.deleteMany({
          where: {
            OR: [
              { trainerId: { in: userIds } },
              { athleteId: { in: userIds } },
              { initiatedById: { in: userIds } },
              { endedById: { in: userIds } },
            ],
          },
        });

        await prisma.user.deleteMany({
          where: {
            id: { in: userIds },
          },
        });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it('enforces one open relationship per pair in PostgreSQL and allows a new relationship after termination', async () => {
    const trainer = await createUser(`open-pair-trainer-${randomUUID()}@example.com`, 'TRAINER');
    const athlete = await createUser(`open-pair-athlete-${randomUUID()}@example.com`, 'ATHLETE');
    const pair = {
      trainerId: trainer.id,
      athleteId: athlete.id,
      initiatedById: trainer.id,
    };
    const pending = await prisma.trainerAthleteRelationship.create({
      data: { ...pair, status: 'PENDING' },
    });

    // Verify the renamed generated delegate still reads/writes the original
    // PostgreSQL table and enum type; do not change the persisted predicate.
    const physical = await prisma.$queryRaw<Array<{ status: string; type: string }>>`
      SELECT status::text AS status, pg_typeof(status)::text AS type
      FROM trainer_athletes WHERE id = ${pending.id}
    `;
    expect(physical).toEqual([{ status: 'PENDING', type: '"TrainerAthleteStatus"' }]);

    await expect(
      prisma.trainerAthleteRelationship.create({ data: { ...pair, status: 'ACTIVE' } }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await prisma.trainerAthleteRelationship.update({
      where: { id: pending.id },
      data: { status: 'ACTIVE' },
    });
    await expect(
      prisma.trainerAthleteRelationship.create({ data: { ...pair, status: 'PENDING' } }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await prisma.trainerAthleteRelationship.update({
      where: { id: pending.id },
      data: { status: 'TERMINATED', endedAt: new Date(), endedById: trainer.id },
    });
    const renewed = await prisma.trainerAthleteRelationship.create({
      data: { ...pair, status: 'PENDING' },
    });

    expect(renewed.status).toBe('PENDING');
  });

  it('serves scoped dashboard counts without leaking other trainers or ended activity', async () => {
    const relationId = randomUUID();
    const foreignRelationId = randomUUID();
    const programId = randomUUID();
    const foreignProgramId = randomUUID();
    const versionId = randomUUID();
    const foreignVersionId = randomUUID();
    const assignmentId = randomUUID();
    const foreignAssignmentId = randomUUID();
    const now = new Date();

    try {
      await prisma.trainerAthleteRelationship.createMany({
        data: [
          {
            id: relationId,
            trainerId: trainerOne.id,
            athleteId: athleteOne.id,
            initiatedById: trainerOne.id,
            status: 'ACTIVE',
          },
          {
            id: foreignRelationId,
            trainerId: trainerTwo.id,
            athleteId: athleteTwo.id,
            initiatedById: trainerTwo.id,
            status: 'ACTIVE',
          },
        ],
      });
      await prisma.trainingProgram.createMany({
        data: [
          { id: programId, trainerId: trainerOne.id, status: 'PUBLISHED' },
          { id: foreignProgramId, trainerId: trainerTwo.id, status: 'PUBLISHED' },
        ],
      });
      await prisma.trainingProgramVersion.createMany({
        data: [
          { id: versionId, programId, version: 1, title: 'Trainer program', status: 'PUBLISHED' },
          {
            id: foreignVersionId,
            programId: foreignProgramId,
            version: 1,
            title: 'Other trainer',
            status: 'PUBLISHED',
          },
        ],
      });
      await prisma.trainingProgramAssignment.createMany({
        data: [
          {
            id: assignmentId,
            versionId,
            trainerAthleteId: relationId,
            athleteId: athleteOne.id,
            assignedById: trainerOne.id,
            status: 'ACTIVE',
          },
          {
            id: foreignAssignmentId,
            versionId: foreignVersionId,
            trainerAthleteId: foreignRelationId,
            athleteId: athleteTwo.id,
            assignedById: trainerTwo.id,
            status: 'ACTIVE',
          },
        ],
      });
      await prisma.workout.createMany({
        data: [
          {
            title: 'Completed own plan',
            athleteId: athleteOne.id,
            createdById: trainerOne.id,
            programAssignmentId: assignmentId,
            status: 'COMPLETED',
            completedAt: new Date(now.getTime() - 86_400_000),
          },
          {
            title: 'Too old for dashboard window',
            athleteId: athleteOne.id,
            createdById: trainerOne.id,
            programAssignmentId: assignmentId,
            status: 'COMPLETED',
            completedAt: new Date(now.getTime() - 32 * 86_400_000),
          },
          {
            title: 'Incomplete workout',
            athleteId: athleteOne.id,
            createdById: trainerOne.id,
            programAssignmentId: assignmentId,
            status: 'PLANNED',
          },
          {
            title: 'Another trainer private workout',
            athleteId: athleteTwo.id,
            createdById: trainerTwo.id,
            programAssignmentId: foreignAssignmentId,
            status: 'COMPLETED',
            completedAt: new Date(now.getTime() - 86_400_000),
          },
        ],
      });

      const me = await request(app!.getHttpServer())
        .get('/trainer-dashboard/overview')
        .set('Cookie', trainerOneCookie)
        .expect('Cache-Control', 'no-store');
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({
        activeClients: 1,
        activeProgramAssignments: 1,
        completedProgramWorkouts30d: 1,
      });
      expect(Date.parse(me.body.asOf) - Date.parse(me.body.windowStart)).toBe(30 * 86_400_000);
      expect(JSON.stringify(me.body)).not.toContain(athleteTwo.email);

      const mine = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', trainerOneCookie)
        .expect('Cache-Control', 'no-store');
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({
        activeProgramAssignments: 1,
        completedProgramWorkouts30d: 1,
      });
      expect(Date.parse(mine.body.asOf) - Date.parse(mine.body.windowStart)).toBe(30 * 86_400_000);
      expect(JSON.stringify(mine.body)).not.toContain(athleteOne.email);
      expect(JSON.stringify(mine.body)).not.toContain(athleteTwo.email);

      const foreignClient = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${foreignRelationId}/progress`)
        .set('Cookie', trainerOneCookie)
        .expect('Cache-Control', 'no-store');
      expect(foreignClient.status).toBe(404);
      const nonexistentClient = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${randomUUID()}/progress`)
        .set('Cookie', trainerOneCookie)
        .expect('Cache-Control', 'no-store');
      expect(nonexistentClient.status).toBe(404);
      const otherTrainerDenied = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', trainerTwoCookie)
        .expect('Cache-Control', 'no-store');
      expect(otherTrainerDenied.status).toBe(404);

      const versionedOverview = await request(app!.getHttpServer())
        .get('/v1/trainer-dashboard/overview')
        .set('Cookie', trainerOneCookie)
        .expect('Cache-Control', 'no-store');
      expect(versionedOverview.status).toBe(200);
      expect(versionedOverview.body).toMatchObject({
        activeClients: me.body.activeClients,
        activeProgramAssignments: me.body.activeProgramAssignments,
        completedProgramWorkouts30d: me.body.completedProgramWorkouts30d,
      });

      const versionedProgress = await request(app!.getHttpServer())
        .get(`/v1/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', trainerOneCookie)
        .expect('Cache-Control', 'no-store');
      expect(versionedProgress.status).toBe(200);
      expect(versionedProgress.body).toMatchObject({
        activeProgramAssignments: mine.body.activeProgramAssignments,
        completedProgramWorkouts30d: mine.body.completedProgramWorkouts30d,
      });

      await request(app!.getHttpServer())
        .get(`/v1/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', trainerTwoCookie)
        .expect('Cache-Control', 'no-store')
        .expect(404);

      // Both URI forms and verified credentials retain scoped aggregate reads.
      const tokens = app!.get(TokenService);
      const trainerBearer = 'Bearer ' + (await tokens.issue(trainerOne.id)).accessToken;
      const otherBearer = 'Bearer ' + (await tokens.issue(trainerTwo.id)).accessToken;
      const athleteBearer = 'Bearer ' + (await tokens.issue(athleteOne.id)).accessToken;
      const http = request(app!.getHttpServer());
      for (const prefix of ['', '/v1']) {
        const overviewPath = prefix + '/trainer-dashboard/overview';
        const progressPath = prefix + '/trainer-dashboard/clients/' + relationId + '/progress';
        expect(
          (
            await http
              .get(overviewPath)
              .set('Authorization', trainerBearer)
              .expect('Cache-Control', 'no-store')
              .expect(200)
          ).body,
        ).toMatchObject({
          activeClients: 1,
          activeProgramAssignments: 1,
          completedProgramWorkouts30d: 1,
        });
        expect(
          (
            await http
              .get(progressPath)
              .set('Authorization', trainerBearer)
              .expect('Cache-Control', 'no-store')
              .expect(200)
          ).body,
        ).toMatchObject({ activeProgramAssignments: 1, completedProgramWorkouts30d: 1 });
        await http
          .get(progressPath)
          .set('Authorization', otherBearer)
          .expect('Cache-Control', 'no-store')
          .expect(404);
        await http
          .get(prefix + '/trainer-dashboard/clients/' + foreignRelationId + '/progress')
          .set('Authorization', trainerBearer)
          .expect('Cache-Control', 'no-store')
          .expect(404);
        for (const path of [overviewPath, progressPath]) {
          await http.get(path).expect('Cache-Control', 'no-store').expect(401);
          const denied = await http
            .get(path)
            .set('Authorization', athleteBearer)
            .expect('Cache-Control', 'no-store')
            .expect(403);
          expect(denied.body).toMatchObject({
            statusCode: 403,
            code: 'FORBIDDEN',
            message: 'Current trainer approval is required',
          });
          expect(denied.headers['cache-control']).toContain('no-store');
          expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
        }
        await http
          .get(prefix + '/trainer-dashboard/clients/not-a-uuid/progress')
          .set('Authorization', athleteBearer)
          .expect('Cache-Control', 'no-store')
          .expect(400);
      }

      // Only the currently approved trainer can request a DB-scoped client
      // assignment page. Other trainers, athletes and ended relations must
      // not be used to infer another client's programs or counts.
      const ownAssignments = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', trainerOneCookie)
        .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: relationId });
      expect(ownAssignments.status).toBe(200);
      expect(ownAssignments.body.meta).toMatchObject({
        total: 1,
        skip: 0,
        take: 5,
        totalPages: 1,
      });
      expect(ownAssignments.body.data).toHaveLength(1);
      expect(ownAssignments.body.data[0]).toMatchObject({
        id: assignmentId,
        trainerAthleteId: relationId,
        status: 'ACTIVE',
        version: { title: 'Trainer program' },
      });
      expect(ownAssignments.body.data[0]).not.toHaveProperty('workouts');
      expect(JSON.stringify(ownAssignments.body)).not.toContain(athleteTwo.email);

      // Valid individual foreign keys are not proof of a coherent assignment.
      // Simulate historical/corrupt records without calling the guarded creator.
      // Both rows sort before the legitimate assignment; exclude before COUNT and LIMIT.
      const inconsistentAthleteId = randomUUID();
      const inconsistentTrainerId = randomUUID();
      const inconsistentIds = [inconsistentAthleteId, inconsistentTrainerId];
      await prisma.trainingProgramAssignment.createMany({
        data: [
          {
            id: inconsistentAthleteId,
            versionId,
            trainerAthleteId: relationId,
            athleteId: athleteTwo.id,
            assignedById: trainerOne.id,
            status: 'COMPLETED',
            assignedAt: new Date(now.getTime() + 60_000),
          },
          {
            id: inconsistentTrainerId,
            versionId,
            trainerAthleteId: relationId,
            athleteId: athleteOne.id,
            assignedById: trainerTwo.id,
            status: 'COMPLETED',
            assignedAt: new Date(now.getTime() + 120_000),
          },
        ],
      });
      try {
        for (const prefix of ['', '/v1']) {
          for (const credentials of [
            { name: 'Cookie', value: trainerOneCookie },
            { name: 'Authorization', value: trainerBearer },
          ]) {
            const path = prefix + '/training-programs/assignments';
            const query = { limit: 1, view: 'summary', trainerAthleteId: relationId };
            const first = await http
              .get(path)
              .set(credentials.name, credentials.value)
              .query({ ...query, page: 1 })
              .expect(200);
            expect(first.body.meta).toMatchObject({ total: 1, skip: 0, take: 1, totalPages: 1 });
            expect(first.body.data.map((row: { id: string }) => row.id)).toEqual([assignmentId]);
            expect(JSON.stringify(first.body)).not.toContain(athleteTwo.email);
            expect(JSON.stringify(first.body)).not.toContain(trainerTwo.email);

            const second = await http
              .get(path)
              .set(credentials.name, credentials.value)
              .query({ ...query, page: 2 })
              .expect(200);
            expect(second.body.meta).toMatchObject({ total: 1, skip: 1, take: 1, totalPages: 1 });
            expect(second.body.data).toEqual([]);

            const completed = await http
              .get(path)
              .set(credentials.name, credentials.value)
              .query({ ...query, page: 1, status: 'COMPLETED' })
              .expect(200);
            expect(completed.body.meta).toMatchObject({ total: 0, totalPages: 0 });
            expect(completed.body.data).toEqual([]);
          }
        }
      } finally {
        await prisma.trainingProgramAssignment.deleteMany({
          where: { id: { in: inconsistentIds } },
        });
      }

      for (const disallowedId of [foreignRelationId, randomUUID()]) {
        const foreignAssignments = await request(app!.getHttpServer())
          .get('/training-programs/assignments')
          .set('Cookie', trainerOneCookie)
          .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: disallowedId });
        expect(foreignAssignments.status).toBe(404);
        expect(JSON.stringify(foreignAssignments.body)).not.toContain(athleteTwo.email);
      }
      const ownAsOtherTrainer = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', trainerTwoCookie)
        .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: relationId });
      expect(ownAsOtherTrainer.status).toBe(404);
      const athleteFiltered = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', athleteOneCookie)
        .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: relationId });
      expect(athleteFiltered.status).toBe(403);
      const unboundedFiltered = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', trainerOneCookie)
        .query({ page: 1, limit: 5, trainerAthleteId: relationId });
      expect(unboundedFiltered.status).toBe(400);
      const invalidFiltered = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', trainerOneCookie)
        .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: 'invalid-id' });
      expect(invalidFiltered.status).toBe(400);

      const other = await request(app!.getHttpServer())
        .get('/trainer-dashboard/overview')
        .set('Cookie', trainerTwoCookie);
      expect(other.status).toBe(200);
      expect(other.body).toMatchObject({
        activeClients: 1,
        activeProgramAssignments: 1,
        completedProgramWorkouts30d: 1,
      });

      const denied = await request(app!.getHttpServer())
        .get('/trainer-dashboard/overview')
        .set('Cookie', athleteOneCookie);
      expect(denied.status).toBe(403);
      const athleteProgressDenied = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', athleteOneCookie);
      expect(athleteProgressDenied.status).toBe(403);
      const unauthenticated = await request(app!.getHttpServer()).get(
        '/trainer-dashboard/overview',
      );
      expect(unauthenticated.status).toBe(401);
      const anonymousClient = await request(app!.getHttpServer()).get(
        `/trainer-dashboard/clients/${relationId}/progress`,
      );
      expect(anonymousClient.status).toBe(401);
      const invalidRelation = await request(app!.getHttpServer())
        .get('/trainer-dashboard/clients/not-a-uuid/progress')
        .set('Cookie', trainerOneCookie);
      expect(invalidRelation.status).toBe(400);

      // Existing browser cookie must not confer Trainer rights after role
      // change in the database; the API checks current grants on each read.
      await prisma.user.update({
        where: { id: trainerOne.id },
        data: { role: 'ATHLETE' },
      });
      const revoked = await request(app!.getHttpServer())
        .get('/trainer-dashboard/overview')
        .set('Cookie', trainerOneCookie);
      expect(revoked.status).toBe(403);
      const revokedClient = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', trainerOneCookie);
      expect(revokedClient.status).toBe(403);
      const revokedFiltered = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', trainerOneCookie)
        .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: relationId });
      expect(revokedFiltered.status).toBe(403);

      // Approved ATHLETE-role trainers retain the same rights, including
      // with credentials issued before approval. Revocation must deny both.
      await prisma.trainerProfile.create({
        data: {
          userId: trainerOne.id,
          isActive: true,
          approvedAt: new Date(),
          approvedById: trainerTwo.id,
        },
      });
      try {
        for (const prefix of ['', '/v1']) {
          for (const [header, credential] of [
            ['Cookie', trainerOneCookie],
            ['Authorization', trainerBearer],
          ] as const) {
            expect(
              (
                await http
                  .get(prefix + '/trainer-dashboard/overview')
                  .set(header, credential)
                  .expect(200)
              ).body,
            ).toMatchObject({
              activeClients: 1,
              activeProgramAssignments: 1,
              completedProgramWorkouts30d: 1,
            });
            await http
              .get(prefix + '/trainer-dashboard/clients/' + relationId + '/progress')
              .set(header, credential)
              .expect(200);
          }
        }
        await prisma.trainerProfile.update({
          where: { userId: trainerOne.id },
          data: { isActive: false, revokedAt: new Date(), revokedById: trainerTwo.id },
        });
        for (const prefix of ['', '/v1']) {
          for (const [header, credential] of [
            ['Cookie', trainerOneCookie],
            ['Authorization', trainerBearer],
          ] as const) {
            await http
              .get(prefix + '/trainer-dashboard/overview')
              .set(header, credential)
              .expect(403);
            await http
              .get(prefix + '/trainer-dashboard/clients/' + relationId + '/progress')
              .set(header, credential)
              .expect(403);
          }
        }
      } finally {
        await prisma.trainerProfile.deleteMany({ where: { userId: trainerOne.id } });
      }

      // After restoring trainer eligibility, an ended collaboration must
      // still return indistinguishable 404, never its previous counts.
      await prisma.user.update({
        where: { id: trainerOne.id },
        data: { role: 'TRAINER' },
      });
      // Exercise the real athlete-initiated transaction, not a direct status
      // update: it must revoke access even for credentials issued beforehand.
      const terminated = await http
        .post('/v1/trainer-athletes/' + relationId + '/terminate')
        .set('Cookie', athleteOneCookie)
        .send({ reason: 'Collaboration ended by athlete' })
        .expect(200);
      expect(terminated.body).toMatchObject({
        id: relationId,
        status: 'TERMINATED',
        endedById: athleteOne.id,
      });
      for (const prefix of ['', '/v1']) {
        for (const [header, credential] of [
          ['Cookie', trainerOneCookie],
          ['Authorization', trainerBearer],
        ] as const) {
          await http
            .get(prefix + '/trainer-dashboard/clients/' + relationId + '/progress')
            .set(header, credential)
            .expect(404);
          await http
            .get(prefix + '/training-programs/assignments')
            .set(header, credential)
            .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: relationId })
            .expect(404);
          const history = await http
            .get(prefix + '/trainer-athletes/' + relationId)
            .set(header, credential)
            .expect(200);
          expect(history.body.status).toBe('TERMINATED');
          expect(JSON.stringify(history.body)).not.toContain(athleteOne.email);
        }
        await http
          .get(prefix + '/trainer-dashboard/clients/' + foreignRelationId + '/progress')
          .set('Cookie', trainerTwoCookie)
          .expect(200);
      }
      const athleteHistory = await http
        .get('/v1/trainer-athletes/' + relationId)
        .set('Cookie', athleteOneCookie)
        .expect(200);
      expect(athleteHistory.body.athlete.email).toBe(athleteOne.email);

      const endedClient = await request(app!.getHttpServer())
        .get(`/trainer-dashboard/clients/${relationId}/progress`)
        .set('Cookie', trainerOneCookie);
      expect(endedClient.status).toBe(404);
      for (const prefix of ['', '/v1']) {
        await http
          .get(prefix + '/trainer-dashboard/clients/' + relationId + '/progress')
          .set('Authorization', trainerBearer)
          .expect(404);
        expect(
          (
            await http
              .get(prefix + '/trainer-dashboard/overview')
              .set('Authorization', trainerBearer)
              .expect(200)
          ).body,
        ).toMatchObject({
          activeClients: 0,
          activeProgramAssignments: 0,
          completedProgramWorkouts30d: 0,
        });
      }
      const endedAssignments = await request(app!.getHttpServer())
        .get('/training-programs/assignments')
        .set('Cookie', trainerOneCookie)
        .query({ page: 1, limit: 5, view: 'summary', trainerAthleteId: relationId });
      expect(endedAssignments.status).toBe(404);
    } finally {
      await prisma.user.update({
        where: { id: trainerOne.id },
        data: { role: 'TRAINER' },
      });
      await prisma.workout.deleteMany({
        where: { programAssignmentId: { in: [assignmentId, foreignAssignmentId] } },
      });
      await prisma.trainingProgramAssignment.deleteMany({
        where: { id: { in: [assignmentId, foreignAssignmentId] } },
      });
      await prisma.trainingProgramVersion.deleteMany({
        where: { id: { in: [versionId, foreignVersionId] } },
      });
      await prisma.trainingProgram.deleteMany({
        where: { id: { in: [programId, foreignProgramId] } },
      });
      await prisma.trainerAthleteRelationship.deleteMany({
        where: { id: { in: [relationId, foreignRelationId] } },
      });
    }
  });

  it('paginates only owned trainer collaborations without leaking athlete-side or tenant records', async () => {
    const relationships = await Promise.all([
      prisma.trainerAthleteRelationship.create({
        data: {
          trainerId: trainerOne.id,
          athleteId: athleteOne.id,
          initiatedById: trainerOne.id,
          status: 'ACTIVE',
        },
        select: { id: true },
      }),
      prisma.trainerAthleteRelationship.create({
        data: {
          trainerId: trainerTwo.id,
          athleteId: trainerOne.id,
          initiatedById: trainerTwo.id,
          status: 'ACTIVE',
        },
        select: { id: true },
      }),
    ]);

    try {
      const response = await request(app!.getHttpServer())
        .get('/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .query({ page: 1, limit: 1, status: 'ACTIVE', scope: 'trainer' });

      expect(response.status).toBe(200);
      expect(response.body.meta).toMatchObject({ total: 1, take: 1, totalPages: 1 });
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0]).toMatchObject({
        trainerId: trainerOne.id,
        athleteId: athleteOne.id,
        status: 'ACTIVE',
        athlete: { id: athleteOne.id, email: athleteOne.email },
      });
      expect(JSON.stringify(response.body)).not.toContain(trainerTwo.email);

      const athleteDenied = await request(app!.getHttpServer())
        .get('/trainer-athletes')
        .set('Cookie', athleteOneCookie)
        .query({ status: 'ACTIVE', scope: 'trainer' });
      expect(athleteDenied.status).toBe(403);

      const foreignTrainer = await request(app!.getHttpServer())
        .get('/trainer-athletes')
        .set('Cookie', trainerTwoCookie)
        .query({ status: 'ACTIVE', scope: 'trainer' });
      expect(foreignTrainer.status).toBe(200);
      expect(foreignTrainer.body.meta.total).toBe(1);
      expect(foreignTrainer.body.data[0].trainerId).toBe(trainerTwo.id);
      expect(JSON.stringify(foreignTrainer.body)).not.toContain(athleteOne.email);
    } finally {
      await prisma.trainerAthleteRelationship.deleteMany({
        where: { id: { in: relationships.map((item) => item.id) } },
      });
    }
  });

  it('should hide athlete identity details when athlete initiated and ended collaboration', async () => {
    let relationshipId: string | undefined;

    // createUser() registers users for afterAll cleanup.
    const newAthlete = await createUser(
      `athlete-history-privacy-${randomUUID()}@example.com`,
      'ATHLETE',
    );

    try {
      const athleteCookie = await login(newAthlete.email);

      // Athlete initiated the relationship.
      const relationship = await prisma.trainerAthleteRelationship.create({
        data: {
          trainerId: trainerOne.id,
          athleteId: newAthlete.id,
          initiatedById: newAthlete.id,
          status: 'ACTIVE',
        },
        select: { id: true },
      });

      relationshipId = relationship.id;

      // Athlete terminates the collaboration.
      const terminateResponse = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${relationship.id}/terminate`)
        .set('Cookie', athleteCookie)
        .send({
          reason: 'Collaboration ended by athlete',
        });

      expect(terminateResponse.status).toBe(200);

      expect(terminateResponse.body).toMatchObject({
        id: relationship.id,
        status: 'TERMINATED',
        initiatedById: newAthlete.id,
        endedById: newAthlete.id,
      });

      // Former trainer reads relationship details.
      const trainerDetails = await request(app!.getHttpServer())
        .get(`/trainer-athletes/${relationship.id}`)
        .set('Cookie', trainerOneCookie);

      expect(trainerDetails.status).toBe(200);

      expect(trainerDetails.body).toMatchObject({
        id: relationship.id,
        status: 'TERMINATED',
        athlete: {
          id: newAthlete.id,
          role: 'ATHLETE',
        },
        initiatedBy: {
          id: newAthlete.id,
          role: 'ATHLETE',
        },
        endedBy: {
          id: newAthlete.id,
          role: 'ATHLETE',
        },
      });

      // None of the nested user objects may expose email.
      expect(trainerDetails.body.athlete).not.toHaveProperty('email');
      expect(trainerDetails.body.initiatedBy).not.toHaveProperty('email');
      expect(trainerDetails.body.endedBy).not.toHaveProperty('email');

      expect(JSON.stringify(trainerDetails.body)).not.toContain(newAthlete.email);

      // Verify historical list response as well.
      const trainerList = await request(app!.getHttpServer())
        .get('/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .query({
          status: 'TERMINATED',
          page: 1,
          limit: 100,
        });

      expect(trainerList.status).toBe(200);

      const historicalItem = trainerList.body.data.find(
        (item: { id: string }) => item.id === relationship.id,
      );

      expect(historicalItem).toBeDefined();

      expect(historicalItem).toMatchObject({
        id: relationship.id,
        status: 'TERMINATED',
      });

      expect(JSON.stringify(historicalItem)).not.toContain(newAthlete.email);

      // Athlete retains full access to their own relationship history.
      const athleteDetails = await request(app!.getHttpServer())
        .get(`/trainer-athletes/${relationship.id}`)
        .set('Cookie', athleteCookie);

      expect(athleteDetails.status).toBe(200);

      expect(athleteDetails.body).toMatchObject({
        athlete: {
          id: newAthlete.id,
          email: newAthlete.email,
        },
        initiatedBy: {
          id: newAthlete.id,
          email: newAthlete.email,
        },
        endedBy: {
          id: newAthlete.id,
          email: newAthlete.email,
        },
      });
    } finally {
      if (relationshipId) {
        await prisma.trainerAthleteRelationship.deleteMany({
          where: { id: relationshipId },
        });
      }
    }
  }, 20_000);

  it.each([
    { status: 'DECLINED', action: 'decline' },
    { status: 'CANCELLED', action: 'cancel' },
  ])(
    'redacts $status relationship history for its former trainer',
    async ({ status, action }) => {
      const athlete = await createUser(
        'closed-history-' + randomUUID() + '@example.com',
        'ATHLETE',
      );
      const cookie = await login(athlete.email);
      const secretName = 'PRIVATE_PROFILE_' + randomUUID();
      let relationshipId: string | undefined;

      try {
        await prisma.profile.create({
          data: {
            userId: athlete.id,
            displayName: secretName,
            firstName: secretName,
            timezone: 'Europe/Kyiv',
          },
        });
        const relationship = await prisma.trainerAthleteRelationship.create({
          data: {
            trainerId: trainerOne.id,
            athleteId: athlete.id,
            initiatedById: trainerOne.id,
            status: 'PENDING',
          },
          select: { id: true },
        });
        relationshipId = relationship.id;

        const actorCookie = action === 'decline' ? cookie : trainerOneCookie;
        const result = await request(app!.getHttpServer())
          .post('/trainer-athletes/' + relationship.id + '/' + action)
          .set('Cookie', actorCookie)
          .send(action === 'cancel' ? { reason: 'Invitation withdrawn' } : {});

        expect(result.status).toBe(200);
        expect(result.body.status).toBe(status);
        if (action === 'cancel') {
          // A trainer must not receive athlete contact data in the mutation response.
          expect(JSON.stringify(result.body)).not.toContain(athlete.email);
        }

        const [trainerDetails, trainerList, athleteDetails, outsiderDetails] = await Promise.all([
          request(app!.getHttpServer())
            .get('/trainer-athletes/' + relationship.id)
            .set('Cookie', trainerOneCookie),
          request(app!.getHttpServer())
            .get('/trainer-athletes')
            .set('Cookie', trainerOneCookie)
            .query({ status, page: 1, limit: 100 }),
          request(app!.getHttpServer())
            .get('/trainer-athletes/' + relationship.id)
            .set('Cookie', cookie),
          request(app!.getHttpServer())
            .get('/trainer-athletes/' + relationship.id)
            .set('Cookie', outsiderCookie),
        ]);

        expect(trainerDetails.status).toBe(200);
        expect(trainerList.status).toBe(200);
        expect(athleteDetails.status).toBe(200);
        expect(outsiderDetails.status).toBe(404);

        const historicalItem = trainerList.body.data.find(
          (item: { id: string }) => item.id === relationship.id,
        );
        expect(historicalItem).toBeDefined();

        for (const payload of [trainerDetails.body, historicalItem]) {
          expect(payload).toMatchObject({
            id: relationship.id,
            status,
            athlete: { id: athlete.id, role: 'ATHLETE' },
          });
          const json = JSON.stringify(payload);
          expect(json).not.toContain(athlete.email);
          expect(json).not.toContain(secretName);
          expect(payload.athlete).not.toHaveProperty('email');
          expect(payload.athlete).not.toHaveProperty('profile');
          expect(payload.athlete).not.toHaveProperty('passwordHash');
          expect(payload.athlete).not.toHaveProperty('avatarKey');
        }

        // The athlete keeps access to their own relationship history.
        expect(athleteDetails.body.athlete.email).toBe(athlete.email);
      } finally {
        if (relationshipId) {
          await prisma.trainerAthleteRelationship.deleteMany({ where: { id: relationshipId } });
        }
        await prisma.profile.deleteMany({ where: { userId: athlete.id } });
      }
    },
    30_000,
  );

  it('keeps an old terminated relationship private after a new collaboration starts', async () => {
    const athlete = await createUser(
      'reconnected-history-' + randomUUID() + '@example.com',
      'ATHLETE',
    );
    const athleteCookie = await login(athlete.email);
    const ids: string[] = [];

    try {
      const first = await prisma.trainerAthleteRelationship.create({
        data: {
          trainerId: trainerOne.id,
          athleteId: athlete.id,
          initiatedById: trainerOne.id,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      ids.push(first.id);

      const ended = await request(app!.getHttpServer())
        .post('/trainer-athletes/' + first.id + '/terminate')
        .set('Cookie', trainerOneCookie)
        .send({ reason: 'Old collaboration ended' });
      expect(ended.status).toBe(200);
      expect(ended.body.status).toBe('TERMINATED');
      expect(JSON.stringify(ended.body)).not.toContain(athlete.email);

      const invited = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .send({ userId: athlete.id });
      expect(invited.status).toBe(201);
      ids.push(invited.body.id);

      const accepted = await request(app!.getHttpServer())
        .post('/trainer-athletes/' + invited.body.id + '/accept')
        .set('Cookie', athleteCookie);
      expect(accepted.status).toBe(200);
      expect(accepted.body.status).toBe('ACTIVE');

      const [oldDetails, newDetails, trainerHistory, outsider] = await Promise.all([
        request(app!.getHttpServer())
          .get('/trainer-athletes/' + first.id)
          .set('Cookie', trainerOneCookie),
        request(app!.getHttpServer())
          .get('/trainer-athletes/' + invited.body.id)
          .set('Cookie', trainerOneCookie),
        request(app!.getHttpServer())
          .get('/trainer-athletes')
          .set('Cookie', trainerOneCookie)
          .query({ page: 1, limit: 100 }),
        request(app!.getHttpServer())
          .get('/trainer-athletes/' + first.id)
          .set('Cookie', trainerTwoCookie),
      ]);

      expect(oldDetails.status).toBe(200);
      expect(newDetails.status).toBe(200);
      expect(trainerHistory.status).toBe(200);
      expect(outsider.status).toBe(404);

      const oldItem = trainerHistory.body.data.find((item: { id: string }) => item.id === first.id);
      const newItem = trainerHistory.body.data.find(
        (item: { id: string }) => item.id === invited.body.id,
      );
      expect(oldItem).toBeDefined();
      expect(newItem).toBeDefined();
      for (const payload of [oldDetails.body, oldItem]) {
        expect(payload.status).toBe('TERMINATED');
        expect(JSON.stringify(payload)).not.toContain(athlete.email);
        expect(payload.athlete).not.toHaveProperty('email');
      }
      for (const payload of [newDetails.body, newItem]) {
        expect(payload.status).toBe('ACTIVE');
        expect(payload.athlete.email).toBe(athlete.email);
        expect(payload.athlete).not.toHaveProperty('passwordHash');
      }
    } finally {
      await prisma.trainerAthleteRelationship.deleteMany({ where: { id: { in: ids } } });
    }
  }, 30_000);

  describe('Authentication and validation', () => {
    it('should reject unauthenticated requests', async () => {
      const response = await request(app!.getHttpServer()).get('/trainer-athletes');

      expect(response.status).toBe(401);
    });

    it('should reject an invalid relationship UUID', async () => {
      const response = await request(app!.getHttpServer())
        .get('/trainer-athletes/not-a-valid-uuid')
        .set('Cookie', trainerOneCookie);

      expect(response.status).toBe(400);
    });

    it('should reject unexpected fields when creating a relationship', async () => {
      const response = await request(app!.getHttpServer())
        .post('/v1/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .send({
          userId: athleteOne.id,
          trainerId: trainerTwo.id,
          status: 'ACTIVE',
        });

      expect(response.status).toBe(400);
    });
  });

  describe('POST /trainer-athletes', () => {
    it('rejects an invitation when trainer approval is revoked after preflight', async () => {
      const approved = await createUser(
        `invite-race-trainer-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const athlete = await createUser(
        `invite-race-athlete-${randomUUID()}@example.com`,
        'ATHLETE',
      );

      await prisma.trainerProfile.create({
        data: {
          userId: approved.id,
          isActive: true,
          approvedAt: new Date(),
          approvedById: trainerOne.id,
        },
      });

      const cookie = await login(approved.email);
      const repository = app!.get(TrainerAthletesRepository);
      const createWithLocks = repository.createWithCurrentCapabilities.bind(repository);
      let intercepted = 0;

      // The service has already read approval when it reaches the repository.
      // Revoke it at exactly this boundary, before the locked DB transaction.
      const spy = vi
        .spyOn(repository, 'createWithCurrentCapabilities')
        .mockImplementation(async (input) => {
          intercepted += 1;
          await prisma.trainerProfile.update({
            where: { userId: approved.id },
            data: { isActive: false, revokedAt: new Date(), revokedById: trainerOne.id },
          });
          return createWithLocks(input);
        });

      try {
        const response = await request(app!.getHttpServer())
          .post('/v1/trainer-athletes')
          .set('Cookie', cookie)
          .send({ userId: athlete.id });

        expect(response.status).toBe(409);
        expect(intercepted).toBe(1);
        expect(response.body.message).toBe('Relationship participants are no longer eligible');

        const unauthorizedRows = await prisma.trainerAthleteRelationship.count({
          where: { trainerId: approved.id, athleteId: athlete.id },
        });
        expect(unauthorizedRows).toBe(0);
      } finally {
        spy.mockRestore();
        await prisma.trainerProfile.deleteMany({ where: { userId: approved.id } });
      }
    }, 25_000);

    it('rejects an invitation when the target trainer is revoked after preflight', async () => {
      const approved = await createUser(
        `invite-target-trainer-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const athlete = await createUser(
        `invite-target-athlete-${randomUUID()}@example.com`,
        'ATHLETE',
      );

      await prisma.trainerProfile.create({
        data: {
          userId: approved.id,
          isActive: true,
          approvedAt: new Date(),
          approvedById: trainerOne.id,
        },
      });

      const cookie = await login(athlete.email);
      const repository = app!.get(TrainerAthletesRepository);
      const createWithLocks = repository.createWithCurrentCapabilities.bind(repository);
      const spy = vi
        .spyOn(repository, 'createWithCurrentCapabilities')
        .mockImplementation(async (input) => {
          await prisma.trainerProfile.update({
            where: { userId: approved.id },
            data: { isActive: false, revokedAt: new Date(), revokedById: trainerOne.id },
          });
          return createWithLocks(input);
        });

      try {
        const response = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', cookie)
          .send({ userId: approved.id });

        expect(response.status).toBe(409);
        expect(
          await prisma.trainerAthleteRelationship.count({
            where: { trainerId: approved.id, athleteId: athlete.id },
          }),
        ).toBe(0);
      } finally {
        spy.mockRestore();
        await prisma.trainerProfile.deleteMany({ where: { userId: approved.id } });
      }
    }, 25_000);

    it('uses current capabilities for approved, revoked and dual-role invitations', async () => {
      const approved = await createUser(
        `approved-relationship-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const firstAthlete = await createUser(
        `first-relationship-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const secondAthlete = await createUser(
        `second-relationship-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const revoked = await createUser(
        `revoked-relationship-${randomUUID()}@example.com`,
        'TRAINER',
      );
      const ids: string[] = [];

      try {
        await prisma.trainerProfile.create({
          data: {
            userId: approved.id,
            isActive: true,
            approvedAt: new Date(),
            approvedById: trainerOne.id,
          },
        });
        await prisma.trainerProfile.create({
          data: {
            userId: revoked.id,
            isActive: false,
            revokedAt: new Date(),
            revokedById: trainerOne.id,
          },
        });

        // Log in after profile creation. Neither role value is upgraded.
        const approvedCookie = await login(approved.email);
        const secondAthleteCookie = await login(secondAthlete.email);
        const revokedCookie = await login(revoked.email);

        const trainerInvites = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', approvedCookie)
          .send({ userId: firstAthlete.id });
        expect(trainerInvites.status).toBe(201);
        expect(trainerInvites.body).toMatchObject({
          trainerId: approved.id,
          athleteId: firstAthlete.id,
          initiatedById: approved.id,
          status: 'PENDING',
        });
        ids.push(trainerInvites.body.id);

        // Approved ATHLETE-role trainers must never receive former-athlete
        // contact details through history or mutation responses.
        const cancelled = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${trainerInvites.body.id}/cancel`)
          .set('Cookie', approvedCookie)
          .send({ reason: 'Invitation withdrawn' });
        expect(cancelled.status).toBe(200);
        expect(cancelled.body.status).toBe('CANCELLED');
        expect(JSON.stringify(cancelled.body)).not.toContain(firstAthlete.email);

        const firstAthleteCookie = await login(firstAthlete.email);
        const [trainerHistoryDetail, trainerHistoryList, athleteHistoryDetail] = await Promise.all([
          request(app!.getHttpServer())
            .get(`/trainer-athletes/${trainerInvites.body.id}`)
            .set('Cookie', approvedCookie),
          request(app!.getHttpServer())
            .get('/trainer-athletes')
            .set('Cookie', approvedCookie)
            .query({ status: 'CANCELLED', page: 1, limit: 100 }),
          request(app!.getHttpServer())
            .get(`/trainer-athletes/${trainerInvites.body.id}`)
            .set('Cookie', firstAthleteCookie),
        ]);

        expect(trainerHistoryDetail.status).toBe(200);
        expect(trainerHistoryList.status).toBe(200);
        expect(athleteHistoryDetail.status).toBe(200);
        expect(JSON.stringify(trainerHistoryDetail.body)).not.toContain(firstAthlete.email);
        const trainerHistoricalItem = trainerHistoryList.body.data.find(
          (item: { id: string }) => item.id === trainerInvites.body.id,
        );
        expect(trainerHistoricalItem).toBeDefined();
        expect(JSON.stringify(trainerHistoricalItem)).not.toContain(firstAthlete.email);
        expect(athleteHistoryDetail.body.athlete.email).toBe(firstAthlete.email);

        // The same account still retains full history from its ATHLETE side.
        const ownAthleteHistory = await prisma.trainerAthleteRelationship.create({
          data: {
            trainerId: trainerOne.id,
            athleteId: approved.id,
            initiatedById: trainerOne.id,
            status: 'TERMINATED',
          },
          select: { id: true },
        });
        ids.push(ownAthleteHistory.id);
        const ownHistory = await request(app!.getHttpServer())
          .get(`/trainer-athletes/${ownAthleteHistory.id}`)
          .set('Cookie', approvedCookie);
        expect(ownHistory.status).toBe(200);
        expect(ownHistory.body.athlete.email).toBe(approved.email);

        const athleteInvites = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', secondAthleteCookie)
          .send({ userId: approved.id });
        expect(athleteInvites.status).toBe(201);
        expect(athleteInvites.body).toMatchObject({
          trainerId: approved.id,
          athleteId: secondAthlete.id,
          initiatedById: secondAthlete.id,
        });
        ids.push(athleteInvites.body.id);

        const revokedInitiator = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', revokedCookie)
          .send({ userId: firstAthlete.id });
        expect(revokedInitiator.status).toBe(400);

        const revokedTarget = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', secondAthleteCookie)
          .send({ userId: revoked.id });
        expect(revokedTarget.status).toBe(400);

        // Both sides may be trainers; userId alone cannot express direction.
        const ambiguous = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', approvedCookie)
          .send({ userId: trainerOne.id });
        expect(ambiguous.status).toBe(400);

        // The same authenticated session loses trainer capability immediately.
        await prisma.trainerProfile.update({
          where: { userId: approved.id },
          data: { isActive: false, revokedAt: new Date(), revokedById: trainerOne.id },
        });
        const afterRevocation = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', approvedCookie)
          .send({ userId: firstAthlete.id });
        expect(afterRevocation.status).toBe(400);

        const unauthorized = await prisma.trainerAthleteRelationship.count({
          where: {
            OR: [{ trainerId: revoked.id }, { athleteId: revoked.id }],
          },
        });
        expect(unauthorized).toBe(0);
      } finally {
        await prisma.trainerAthleteRelationship.deleteMany({ where: { id: { in: ids } } });
        await prisma.trainerProfile.deleteMany({
          where: { userId: { in: [approved.id, revoked.id] } },
        });
      }
    }, 30_000);

    it('should allow a trainer to initiate a relationship', async () => {
      const http = request(app!.getHttpServer());
      const token = await http
        .post('/auth/token')
        .send({ email: trainerOne.email, password })
        .expect(200);
      const response = await http
        .post('/v1/trainer-athletes')
        .set('Authorization', 'Bearer ' + String(token.body.accessToken))
        .send({
          userId: athleteOne.id,
        })
        .expect('Cache-Control', 'no-store');

      expect(response.status).toBe(201);

      expect(response.body).toMatchObject({
        trainerId: trainerOne.id,
        athleteId: athleteOne.id,
        initiatedById: trainerOne.id,
        status: 'PENDING',
      });

      trainerInitiatedRelationshipId = response.body.id;
    });

    it('should allow the athlete to initiate a relationship', async () => {
      const response = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', athleteTwoCookie)
        .send({
          userId: trainerOne.id,
        });

      expect(response.status).toBe(201);

      expect(response.body).toMatchObject({
        trainerId: trainerOne.id,
        athleteId: athleteTwo.id,
        initiatedById: athleteTwo.id,
        status: 'PENDING',
      });

      athleteInitiatedRelationshipId = response.body.id;
    });

    it('should reject a duplicate open relationship', async () => {
      const response = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .send({
          userId: athleteOne.id,
        });

      expect(response.status).toBe(409);
    });
  });

  describe('GET /trainer-athletes', () => {
    it('updates read privacy after approval revocation and denies stale admin sessions', async () => {
      const approved = await createUser(`read-approved-${randomUUID()}@example.com`, 'ATHLETE');
      const athlete = await createUser(`read-athlete-${randomUUID()}@example.com`, 'ATHLETE');
      const invited = await createUser(`read-invited-${randomUUID()}@example.com`, 'ATHLETE');
      const ids: string[] = [];

      try {
        await prisma.trainerProfile.create({
          data: {
            userId: approved.id,
            isActive: true,
            approvedAt: new Date(),
            approvedById: trainerOne.id,
          },
        });

        const cookie = await login(approved.email);
        const active = await prisma.trainerAthleteRelationship.create({
          data: {
            trainerId: approved.id,
            athleteId: athlete.id,
            initiatedById: approved.id,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        ids.push(active.id);

        const pending = await prisma.trainerAthleteRelationship.create({
          data: {
            trainerId: approved.id,
            athleteId: invited.id,
            initiatedById: approved.id,
            status: 'PENDING',
          },
          select: { id: true },
        });
        ids.push(pending.id);

        // The same user is also an athlete in another, already ended relationship.
        const ownHistory = await prisma.trainerAthleteRelationship.create({
          data: {
            trainerId: trainerOne.id,
            athleteId: approved.id,
            initiatedById: approved.id,
            status: 'TERMINATED',
          },
          select: { id: true },
        });
        ids.push(ownHistory.id);

        const [beforeList, beforeDetails] = await Promise.all([
          request(app!.getHttpServer()).get('/trainer-athletes').set('Cookie', cookie),
          request(app!.getHttpServer()).get(`/trainer-athletes/${active.id}`).set('Cookie', cookie),
        ]);
        expect(beforeList.status).toBe(200);
        expect(beforeDetails.status).toBe(200);
        expect(beforeDetails.body.athlete.email).toBe(athlete.email);

        await prisma.trainerProfile.update({
          where: { userId: approved.id },
          data: { isActive: false, revokedAt: new Date(), revokedById: trainerOne.id },
        });

        const [revokedList, activeDetails, pendingDetails, ownHistoryDetails] = await Promise.all([
          request(app!.getHttpServer()).get('/trainer-athletes').set('Cookie', cookie),
          request(app!.getHttpServer()).get(`/trainer-athletes/${active.id}`).set('Cookie', cookie),
          request(app!.getHttpServer())
            .get(`/trainer-athletes/${pending.id}`)
            .set('Cookie', cookie),
          request(app!.getHttpServer())
            .get(`/trainer-athletes/${ownHistory.id}`)
            .set('Cookie', cookie),
        ]);

        expect(revokedList.status).toBe(200);
        expect(activeDetails.status).toBe(200);
        expect(pendingDetails.status).toBe(200);
        expect(ownHistoryDetails.status).toBe(200);
        expect(activeDetails.body.status).toBe('ACTIVE');
        expect(pendingDetails.body.status).toBe('PENDING');

        for (const item of [activeDetails.body, pendingDetails.body]) {
          expect(JSON.stringify(item)).not.toContain(athlete.email);
          expect(JSON.stringify(item)).not.toContain(invited.email);
          expect(item.athlete).not.toHaveProperty('email');
        }

        const activeListItem = revokedList.body.data.find(
          (item: { id: string }) => item.id === active.id,
        );
        const pendingListItem = revokedList.body.data.find(
          (item: { id: string }) => item.id === pending.id,
        );
        expect(activeListItem).toBeDefined();
        expect(pendingListItem).toBeDefined();
        expect(activeListItem.athlete).not.toHaveProperty('email');
        expect(pendingListItem.athlete).not.toHaveProperty('email');
        expect(ownHistoryDetails.body.athlete.email).toBe(approved.email);

        // Read-only redaction does not lock out an existing trainer's cleanup actions.
        const ended = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${active.id}/terminate`)
          .set('Cookie', cookie)
          .send({ reason: 'Revoked trainer access' });
        const cancelled = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${pending.id}/cancel`)
          .set('Cookie', cookie);
        expect(ended.status).toBe(200);
        expect(cancelled.status).toBe(200);

        await prisma.user.update({
          where: { id: approved.id },
          data: { role: 'ADMIN' },
        });

        const [deniedList, deniedDetails] = await Promise.all([
          request(app!.getHttpServer()).get('/trainer-athletes').set('Cookie', cookie),
          request(app!.getHttpServer())
            .get(`/trainer-athletes/${ownHistory.id}`)
            .set('Cookie', cookie),
        ]);
        expect(deniedList.status).toBe(403);
        expect(deniedDetails.status).toBe(403);
      } finally {
        await prisma.trainerAthleteRelationship.deleteMany({ where: { id: { in: ids } } });
        await prisma.trainerProfile.deleteMany({ where: { userId: approved.id } });
      }
    }, 40_000);

    it.each(['', '/v1'])(
      'should return relationships for the trainer (prefix %s)',
      async (prefix) => {
        const response = await request(app!.getHttpServer())
          .get(`${prefix}/trainer-athletes`)
          .set('Cookie', trainerOneCookie)
          .query({
            status: 'PENDING',
            page: 1,
            limit: 10,
          });

        expect(response.status).toBe(200);

        const ids = response.body.data.map((relationship: { id: string }) => relationship.id);

        expect(ids).toContain(trainerInitiatedRelationshipId);
        expect(ids).toContain(athleteInitiatedRelationshipId);
      },
    );

    it('should return relationships for the athlete', async () => {
      const response = await request(app!.getHttpServer())
        .get('/trainer-athletes')
        .set('Cookie', athleteTwoCookie);

      expect(response.status).toBe(200);

      const ids = response.body.data.map((relationship: { id: string }) => relationship.id);

      expect(ids).toContain(athleteInitiatedRelationshipId);
    });

    it('should not return another user relationships', async () => {
      const response = await request(app!.getHttpServer())
        .get('/trainer-athletes')
        .set('Cookie', outsiderCookie);

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([]);
    });
  });

  it('enforces authentication and participant boundaries for both write URI forms', async () => {
    const http = request(app!.getHttpServer());
    const path = '/trainer-athletes';
    const detail = path + '/' + trainerInitiatedRelationshipId;
    const compare = compareAuthorizationResponses(app!);
    const before = await prisma.trainerAthleteRelationship.findUniqueOrThrow({
      where: { id: trainerInitiatedRelationshipId },
    });
    await http.get('/v1' + path).expect(401);
    await http
      .get('/v2' + path)
      .set('Cookie', trainerOneCookie)
      .expect(404);
    for (const [route, body] of [
      [path, { userId: athleteOne.id }],
      [detail + '/accept', {}],
      [detail + '/decline', {}],
      [detail + '/cancel', { reason: 'Unauthorized cancellation' }],
      [detail + '/terminate', { reason: 'Unauthorized termination' }],
    ] as const) {
      for (const uri of [route, '/v1' + route]) {
        await http.post(uri).send(body).expect('Cache-Control', 'no-store').expect(401);
        await http
          .post(uri)
          .set('Cookie', trainerOneCookie)
          .set('Origin', 'https://untrusted.example.test')
          .send(body)
          .expect(401);
        if (route !== path) {
          await compare(
            () => http.post(uri).set('Cookie', outsiderCookie).send(body),
            404,
            'handler',
          );
        }
      }
      await http
        .post('/v2' + route)
        .set('Cookie', trainerOneCookie)
        .send(body)
        .expect(404);
    }
    expect(
      await prisma.trainerAthleteRelationship.findUniqueOrThrow({
        where: { id: trainerInitiatedRelationshipId },
      }),
    ).toEqual(before);
  });

  describe('GET /trainer-athletes/:id', () => {
    it.each(['', '/v1'])(
      'should return relationship details to a participant (prefix %s)',
      async (prefix) => {
        const response = await request(app!.getHttpServer())
          .get(`${prefix}/trainer-athletes/${trainerInitiatedRelationshipId}`)
          .set('Cookie', athleteOneCookie);

        expect(response.status).toBe(200);
        expect(response.body.id).toBe(trainerInitiatedRelationshipId);
      },
    );

    it.each(['', '/v1'])(
      'should hide a relationship from an unrelated user (prefix %s)',
      async (prefix) => {
        const response = await request(app!.getHttpServer())
          .get(`${prefix}/trainer-athletes/${trainerInitiatedRelationshipId}`)
          .set('Cookie', outsiderCookie);

        expect(response.status).toBe(404);
      },
    );
  });

  describe('Accept and decline', () => {
    it('accepts an approved ATHLETE-role trainer, then rejects revocation and allows cleanup', async () => {
      const approved = await createUser(
        `approved-transition-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const firstAthlete = await createUser(
        `transition-athlete-one-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const secondAthlete = await createUser(
        `transition-athlete-two-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const ids: string[] = [];

      try {
        await prisma.trainerProfile.create({
          data: {
            userId: approved.id,
            isActive: true,
            approvedAt: new Date(),
            approvedById: trainerOne.id,
          },
        });

        const trainerCookie = await login(approved.email);
        const athleteOneCookie = await login(firstAthlete.email);
        const athleteTwoCookie = await login(secondAthlete.email);

        const initial = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', athleteOneCookie)
          .send({ userId: approved.id });
        expect(initial.status).toBe(201);
        ids.push(initial.body.id);

        const accepted = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${initial.body.id}/accept`)
          .set('Cookie', trainerCookie);
        expect(accepted.status).toBe(200);
        expect(accepted.body).toMatchObject({
          trainerId: approved.id,
          athleteId: firstAthlete.id,
          status: 'ACTIVE',
        });

        const second = await request(app!.getHttpServer())
          .post('/trainer-athletes')
          .set('Cookie', athleteTwoCookie)
          .send({ userId: approved.id });
        expect(second.status).toBe(201);
        ids.push(second.body.id);

        const repository = app!.get(TrainerAthletesRepository);
        const acceptPending = repository.acceptPendingInvitation.bind(repository);
        // Commit the revocation after preflight but before the real conditional update.
        const accept = vi
          .spyOn(repository, 'acceptPendingInvitation')
          .mockImplementationOnce(async (command) => {
            await prisma.trainerProfile.update({
              where: { userId: approved.id },
              data: { isActive: false, revokedAt: new Date(), revokedById: trainerOne.id },
            });
            return acceptPending(command);
          });

        try {
          const conflict = await request(app!.getHttpServer())
            .post(`/trainer-athletes/${second.body.id}/accept`)
            .set('Cookie', trainerCookie)
            .expect(409);
          expect(accept).toHaveBeenCalledOnce();
          expect(conflict.body).toMatchObject({
            code: 'CONFLICT',
            message: 'Relationship state has changed. Reload and try again.',
          });
        } finally {
          accept.mockRestore();
        }

        // The original session still works, but subsequent requests fail preflight.
        const noActivation = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${second.body.id}/accept`)
          .set('Cookie', trainerCookie);
        expect(noActivation.status).toBe(409);
        expect(noActivation.body.message).toBe('Relationship participants are no longer eligible');

        const stillPending = await prisma.trainerAthleteRelationship.findUnique({
          where: { id: second.body.id },
          select: { status: true, respondedAt: true },
        });
        expect(stillPending).toEqual({ status: 'PENDING', respondedAt: null });

        // Revoked trainers can exit an invitation and an active relationship.
        const declined = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${second.body.id}/decline`)
          .set('Cookie', trainerCookie);
        expect(declined.status).toBe(200);
        expect(declined.body.status).toBe('DECLINED');
        expect(JSON.stringify(declined.body)).not.toContain(secondAthlete.email);

        const terminated = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${initial.body.id}/terminate`)
          .set('Cookie', trainerCookie)
          .send({ reason: 'Trainer permission revoked' });
        expect(terminated.status).toBe(200);
        expect(terminated.body.status).toBe('TERMINATED');
        expect(JSON.stringify(terminated.body)).not.toContain(firstAthlete.email);
      } finally {
        await prisma.trainerAthleteRelationship.deleteMany({ where: { id: { in: ids } } });
        await prisma.trainerProfile.deleteMany({ where: { userId: approved.id } });
      }
    }, 30_000);

    it('rejects a stale trainer session after an account is promoted to admin', async () => {
      const trainer = await createUser(`transition-admin-${randomUUID()}@example.com`, 'TRAINER');
      const athlete = await createUser(
        `transition-admin-athlete-${randomUUID()}@example.com`,
        'ATHLETE',
      );
      const cookie = await login(trainer.email);
      const relationship = await prisma.trainerAthleteRelationship.create({
        data: {
          trainerId: trainer.id,
          athleteId: athlete.id,
          initiatedById: trainer.id,
          status: 'PENDING',
        },
        select: { id: true },
      });

      try {
        await prisma.user.update({
          where: { id: trainer.id },
          data: { role: 'ADMIN' },
        });

        const response = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${relationship.id}/cancel`)
          .set('Cookie', cookie);
        expect(response.status).toBe(403);

        const current = await prisma.trainerAthleteRelationship.findUnique({
          where: { id: relationship.id },
          select: { status: true },
        });
        expect(current?.status).toBe('PENDING');
      } finally {
        await prisma.trainerAthleteRelationship.deleteMany({ where: { id: relationship.id } });
      }
    }, 20_000);

    it('should reject acceptance by the request initiator', async () => {
      const response = await request(app!.getHttpServer())
        .post(`/v1/trainer-athletes/${trainerInitiatedRelationshipId}/accept`)
        .set('Cookie', trainerOneCookie);

      expect(response.status).toBe(403);
    });

    it('should allow the recipient to accept the request', async () => {
      const response = await request(app!.getHttpServer())
        .post(`/v1/trainer-athletes/${trainerInitiatedRelationshipId}/accept`)
        .set('Cookie', athleteOneCookie);

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: trainerInitiatedRelationshipId,
        status: 'ACTIVE',
      });

      expect(response.body.respondedAt).toBeTruthy();
      const http = request(app!.getHttpServer());
      const path = '/trainer-athletes/' + trainerInitiatedRelationshipId;
      await http
        .post(path + '/accept')
        .set('Cookie', athleteOneCookie)
        .expect(409);
      const legacy = await http.get(path).set('Cookie', athleteOneCookie).expect(200);
      await http
        .get('/v1' + path)
        .set('Cookie', athleteOneCookie)
        .expect(200, legacy.body);
      expect(legacy.body).toMatchObject({
        status: 'ACTIVE',
        respondedAt: response.body.respondedAt,
      });
    });

    it('should reject a duplicate active relationship', async () => {
      const response = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', athleteOneCookie)
        .send({
          userId: trainerOne.id,
        });

      expect(response.status).toBe(409);
    });

    it('should reject declining a request by its initiator', async () => {
      const response = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${athleteInitiatedRelationshipId}/decline`)
        .set('Cookie', athleteTwoCookie);

      expect(response.status).toBe(403);
    });

    it('should allow the recipient to decline a pending request', async () => {
      const createResponse = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', athleteTwoCookie)
        .send({
          userId: trainerTwo.id,
        });

      expect(createResponse.status).toBe(201);

      declinedRelationshipId = createResponse.body.id;

      const response = await request(app!.getHttpServer())
        .post(`/v1/trainer-athletes/${declinedRelationshipId}/decline`)
        .set('Cookie', trainerTwoCookie);

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: declinedRelationshipId,
        status: 'DECLINED',
      });

      expect(response.body.respondedAt).toBeTruthy();
    });

    it('should allow a new request after a declined relationship', async () => {
      const response = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', athleteTwoCookie)
        .send({
          userId: trainerTwo.id,
        });

      const cancelResponse = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${response.body.id}/cancel`)
        .set('Cookie', athleteTwoCookie);

      expect(cancelResponse.status).toBe(200);
      expect(cancelResponse.body.status).toBe('CANCELLED');
      expect(response.status).toBe(201);
      expect(response.body.status).toBe('PENDING');
      expect(response.body.id).not.toBe(declinedRelationshipId);
    });
  });

  describe('Cancel pending requests', () => {
    it('preserves the winning cancellation when a decline reaches the same pending write', async () => {
      const athlete = await createUser(`close-invitation-${randomUUID()}@example.com`, 'ATHLETE');
      const athleteCookie = await login(athlete.email);
      const invitation = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .send({ userId: athlete.id })
        .expect(201);
      const id = invitation.body.id as string;

      const repository = app!.get(TrainerAthletesRepository);
      const close = repository.closePendingInvitation.bind(repository);
      const write = vi
        .spyOn(repository, 'closePendingInvitation')
        .mockImplementationOnce(async (command) => {
          // Let cancellation commit after decline preflight and before its conditional write.
          const cancelled = await request(app!.getHttpServer())
            .post(`/v1/trainer-athletes/${id}/cancel`)
            .set('Cookie', trainerOneCookie)
            .send({ reason: 'Plans changed' })
            .expect(200);
          expect(cancelled.body).toMatchObject({ status: 'CANCELLED', endedById: trainerOne.id });
          expect(JSON.stringify(cancelled.body)).not.toContain(athlete.email);
          return close(command);
        });

      try {
        const declined = await request(app!.getHttpServer())
          .post(`/trainer-athletes/${id}/decline`)
          .set('Cookie', athleteCookie)
          .expect(409);
        expect(declined.body).toMatchObject({
          code: 'CONFLICT',
          message: 'Relationship state has changed. Reload and try again.',
        });
        expect(write).toHaveBeenCalledTimes(2);
        await expect(
          prisma.trainerAthleteRelationship.findUniqueOrThrow({ where: { id } }),
        ).resolves.toMatchObject({
          status: 'CANCELLED',
          respondedAt: null,
          endedAt: expect.any(Date),
          endedById: trainerOne.id,
          endReason: 'Plans changed',
        });
      } finally {
        write.mockRestore();
      }
    });

    it('should reject cancellation by the request recipient', async () => {
      const response = await request(app!.getHttpServer())
        .post(`/v1/trainer-athletes/${athleteInitiatedRelationshipId}/cancel`)
        .set('Cookie', trainerOneCookie)
        .send({
          reason: 'Should not be allowed',
        });

      expect(response.status).toBe(403);
    });

    it('should allow the initiator to cancel a pending request', async () => {
      const response = await request(app!.getHttpServer())
        .post(`/v1/trainer-athletes/${athleteInitiatedRelationshipId}/cancel`)
        .set('Cookie', athleteTwoCookie)
        .send({
          reason: 'Changed my mind',
        });

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: athleteInitiatedRelationshipId,
        status: 'CANCELLED',
        endedById: athleteTwo.id,
        endReason: 'Changed my mind',
      });

      expect(response.body.endedAt).toBeTruthy();
    });

    it('should allow a new request after cancellation', async () => {
      const response = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', trainerOneCookie)
        .send({
          userId: athleteTwo.id,
        });

      expect(response.status).toBe(201);
      expect(response.body.status).toBe('PENDING');

      const cancelResponse = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${response.body.id}/cancel`)
        .set('Cookie', trainerOneCookie);

      expect(cancelResponse.status).toBe(200);
      expect(cancelResponse.body.status).toBe('CANCELLED');
    });
  });

  describe('Terminate active relationships', () => {
    it('should allow the trainer to terminate an active relationship', async () => {
      const response = await request(app!.getHttpServer())
        .post(`/v1/trainer-athletes/${trainerInitiatedRelationshipId}/terminate`)
        .set('Cookie', trainerOneCookie)
        .send({
          reason: 'Cooperation ended by trainer',
        });

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: trainerInitiatedRelationshipId,
        status: 'TERMINATED',
        endedById: trainerOne.id,
        endReason: 'Cooperation ended by trainer',
      });

      expect(response.body.endedAt).toBeTruthy();
    });

    it('should allow a new request after termination', async () => {
      const createResponse = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', athleteOneCookie)
        .send({
          userId: trainerOne.id,
        });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.status).toBe('PENDING');

      const acceptResponse = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${createResponse.body.id}/accept`)
        .set('Cookie', trainerOneCookie);

      expect(acceptResponse.status).toBe(200);
      expect(acceptResponse.body.status).toBe('ACTIVE');

      const terminateResponse = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${createResponse.body.id}/terminate`)
        .set('Cookie', athleteOneCookie)
        .send({
          reason: 'Cooperation ended by athlete',
        });

      expect(terminateResponse.status).toBe(200);

      expect(terminateResponse.body).toMatchObject({
        status: 'TERMINATED',
        endedById: athleteOne.id,
        endReason: 'Cooperation ended by athlete',
      });
    });

    it('should reject termination of a pending relationship', async () => {
      const createResponse = await request(app!.getHttpServer())
        .post('/trainer-athletes')
        .set('Cookie', trainerTwoCookie)
        .send({
          userId: athleteTwo.id,
        });

      expect(createResponse.status).toBe(201);

      const response = await request(app!.getHttpServer())
        .post(`/trainer-athletes/${createResponse.body.id}/terminate`)
        .set('Cookie', trainerTwoCookie);

      expect(response.status).toBe(409);
    });
  });
});
