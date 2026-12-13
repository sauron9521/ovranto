import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { PasswordHasher, SessionService, TokenService } from '@nestjs/authentication';
import {
  NotFoundException,
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TrainerAthletesService } from '../../../src/core/trainer-athlete-relationships/services/trainer-athletes.service.js';
import { TrainerAthletesRepository } from '../../../src/core/trainer-athlete-relationships/repositories/trainer-athletes.repository.js';
import { AppModule } from '../../../src/app.module.js';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { ExerciseTrainerAccessRepository } from '../../../src/core/exercises/repositories/exercise-trainer-access.repository.js';
import { ExercisesService } from '../../../src/core/exercises/services/exercises.service.js';
import { buildExerciseVisibilityWhere } from '../../../src/core/exercises/policies/exercise-access.policy.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Exercise trainer access (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerId = '';
  let trainerId = '';
  let otherTrainerId = '';
  let outsiderId = '';
  let relationshipId = '';
  let sharedId = '';
  let privateId = '';
  let foreignId = '';
  let globalId = '';
  let ownerCookie = '';
  let trainerCookie = '';
  let outsiderCookie = '';

  const suffix = randomUUID();
  const password = 'StrongPassword123!';
  const base = `trainer-grants-${suffix}`;
  const ids: string[] = [];

  function cookieFrom(headers: string | string[] | undefined): string {
    const entries = Array.isArray(headers) ? headers : headers ? [headers] : [];
    const cookie = entries
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='));
    if (!cookie) throw new Error('Missing session cookie');
    return cookie;
  }

  async function login(email: string) {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });
    expect(response.status).toBe(200);
    return cookieFrom(response.headers['set-cookie']);
  }

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Residual authorization rehearsal requires disposable loopback PostgreSQL');
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), AppModule],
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

    const passwordHash = await app.get(PasswordHasher).hash(password);
    async function createUser(key: string, role: 'ATHLETE' | 'TRAINER') {
      const email = `${base}-${key}@example.test`;
      const user = await prisma.user.create({
        data: { email, passwordHash, role },
        select: { id: true },
      });
      ids.push(user.id);
      return { id: user.id, email };
    }

    const owner = await createUser('owner', 'ATHLETE');
    const trainer = await createUser('trainer', 'TRAINER');
    const otherTrainer = await createUser('other-trainer', 'TRAINER');
    const outsider = await createUser('outsider', 'ATHLETE');
    ownerId = owner.id;
    trainerId = trainer.id;
    otherTrainerId = otherTrainer.id;
    outsiderId = outsider.id;

    const relationship = await prisma.trainerAthleteRelationship.create({
      data: {
        trainerId,
        athleteId: ownerId,
        initiatedById: ownerId,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    relationshipId = relationship.id;

    async function makeExercise(
      source: 'GLOBAL' | 'ATHLETE_CUSTOM',
      createdById: string | null,
      visibility: 'PRIVATE' | 'SELECTED_TRAINERS' | null,
    ) {
      return prisma.exercise.create({
        data: {
          name: `${base}-exercise`,
          source,
          createdById,
          visibility,
          exerciseType: 'STRENGTH',
        },
        select: { id: true },
      });
    }

    sharedId = (await makeExercise('ATHLETE_CUSTOM', ownerId, 'SELECTED_TRAINERS')).id;
    privateId = (await makeExercise('ATHLETE_CUSTOM', ownerId, 'PRIVATE')).id;
    foreignId = (await makeExercise('ATHLETE_CUSTOM', outsiderId, 'SELECTED_TRAINERS')).id;
    globalId = (await makeExercise('GLOBAL', null, null)).id;

    ownerCookie = await login(owner.email);
    trainerCookie = await login(trainer.email);
    outsiderCookie = await login(outsider.email);
  }, 30_000);

  beforeEach(async () => {
    await prisma.exercise.update({
      where: { id: sharedId },
      data: { visibility: 'SELECTED_TRAINERS', isArchived: false },
    });
    await prisma.trainerAthleteRelationship.update({
      where: { id: relationshipId },
      data: { status: 'ACTIVE', endedAt: null, endedById: null },
    });
    await prisma.exerciseTrainerAccess.updateMany({
      where: { exerciseId: sharedId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        const exerciseIds = [sharedId, privateId, foreignId, globalId].filter(Boolean);
        if (exerciseIds.length) {
          await prisma.exercise.deleteMany({ where: { id: { in: exerciseIds } } });
        }
        if (relationshipId) {
          await prisma.trainerAthleteRelationship.delete({ where: { id: relationshipId } });
        }
        if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it('requires authentication and athlete ownership', async () => {
    const path = `/exercises/${sharedId}/trainer-access`;
    const http = request(app.getHttpServer());
    for (const uri of [path, '/v1' + path]) {
      await http.post(uri).send({ trainerId }).expect(401);
      await http.delete(uri + '/' + trainerId).expect(401);
      await http
        .post(uri)
        .set('Cookie', ownerCookie)
        .set('Origin', 'https://untrusted.example.test')
        .send({ trainerId })
        .expect(401);
      await http
        .delete(uri + '/' + trainerId)
        .set('Cookie', ownerCookie)
        .set('Origin', 'https://untrusted.example.test')
        .expect(401);
      await http.post(uri).set('Cookie', outsiderCookie).send({ trainerId }).expect(404);
      await http
        .delete(uri + '/' + trainerId)
        .set('Cookie', outsiderCookie)
        .expect(404);
    }
    expect(
      (
        await request(app.getHttpServer())
          .post(path)
          .set('Cookie', trainerCookie)
          .send({ trainerId })
      ).status,
    ).toBe(404);
    expect((await request(app.getHttpServer()).get(path).set('Cookie', trainerCookie)).status).toBe(
      404,
    );
    expect(
      (
        await request(app.getHttpServer())
          .post(`/exercises/${foreignId}/trainer-access`)
          .set('Cookie', ownerCookie)
          .send({ trainerId })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/exercises/${globalId}/trainer-access`)
          .set('Cookie', ownerCookie)
          .send({ trainerId })
      ).status,
    ).toBe(404);
  });

  it('preserves realm, ownership, validation and grant state across both URI forms', async () => {
    const http = request(app.getHttpServer());
    const sessions = app.get(SessionService);
    const tokens = app.get(TokenService);
    const adminSessions = app.get(AdminCookieAuthService).sessions;
    const admin = await prisma.user.create({
      data: { email: base + '-admin@example.test', passwordHash: 'fixture-only', role: 'ADMIN' },
      select: { id: true },
    });
    ids.push(admin.id);
    try {
      const bearer = async (id: string) => 'Bearer ' + (await tokens.issue(id)).accessToken;
      const adminCookie = (await sessions.create(admin.id)).cookie.split(';')[0]!;
      const dedicatedCookie = (
        await adminSessions.create(admin.id, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!;
      const adminToken = await bearer(admin.id);
      const outsiderToken = await bearer(outsiderId);
      const trainerToken = await bearer(trainerId);
      const ownerToken = await bearer(ownerId);
      for (const prefix of ['', '/v1']) {
        const path = prefix + '/exercises/' + sharedId + '/trainer-access';
        const granted = await http
          .post(path)
          .set('Authorization', ownerToken)
          .send({ trainerId })
          .expect(200);
        const before = await prisma.exerciseTrainerAccess.findUniqueOrThrow({
          where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
        });
        for (const [method, uri, body] of [
          ['get', path, undefined],
          ['post', path, { trainerId }],
          ['delete', path + '/' + trainerId, undefined],
        ] as const) {
          const call = () => {
            const result = http[method](uri);
            return body ? result.send(body) : result;
          };
          await call().expect(401);
          await call().set('Cookie', dedicatedCookie).expect(401);
          await call().set('Cookie', outsiderCookie).expect(404);
          await call().set('Authorization', outsiderToken).expect(404);
          await call().set('Authorization', trainerToken).expect(404);
          for (const [header, credential] of [
            ['Cookie', adminCookie],
            ['Authorization', adminToken],
          ] as const) {
            const denied = await call().set(header, credential).expect(403);
            expect(denied.body).toMatchObject({
              statusCode: 403,
              code: 'FORBIDDEN',
              message: 'Only athletes can share their personal exercises',
            });
            expect(denied.headers['cache-control']).toContain('no-store');
            expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
          }
        }
        await http
          .get(prefix + '/exercises/not-a-uuid/trainer-access')
          .set('Cookie', adminCookie)
          .expect(400);
        await http
          .post(path)
          .set('Authorization', adminToken)
          .send({ trainerId: 'not-a-uuid' })
          .expect(400);
        await http
          .delete(path + '/not-a-uuid')
          .set('Cookie', adminCookie)
          .expect(400);
        expect(
          await prisma.exerciseTrainerAccess.findUniqueOrThrow({
            where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
          }),
        ).toEqual(before);
        await http.get(path).set('Authorization', ownerToken).expect(200, [granted.body]);
        await http.get(path).set('Cookie', ownerCookie).expect(200, [granted.body]);
        await http
          .delete(path + '/' + trainerId)
          .set('Authorization', ownerToken)
          .expect(204);
        await http.get(path).set('Cookie', ownerCookie).expect(200, []);
      }
    } finally {
      await adminSessions.revokeAll(admin.id);
      await sessions.revokeAll(admin.id);
      await tokens.revokeAll(admin.id);
      await prisma.user.deleteMany({ where: { id: admin.id } });
    }
  }, 20_000);

  it('rejects private exercises, inactive relationships and malformed IDs', async () => {
    const appServer = app.getHttpServer();
    expect(
      (
        await request(appServer)
          .post(`/exercises/${privateId}/trainer-access`)
          .set('Cookie', ownerCookie)
          .send({ trainerId })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(appServer)
          .post(`/v1/exercises/${sharedId}/trainer-access`)
          .set('Cookie', ownerCookie)
          .send({ trainerId: otherTrainerId })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(appServer)
          .post(`/exercises/${sharedId}/trainer-access`)
          .set('Cookie', ownerCookie)
          .send({ trainerId: 'not-a-uuid' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(appServer)
          .post(`/exercises/${sharedId}/trainer-access`)
          .set('Cookie', ownerCookie)
          .send({ trainerId, role: 'ADMIN' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(appServer)
          .delete(`/v1/exercises/${sharedId}/trainer-access/nope`)
          .set('Cookie', ownerCookie)
      ).status,
    ).toBe(400);
  });

  it('grants, lists and revokes; hides data from non-granted trainers', async () => {
    const path = `/exercises/${sharedId}/trainer-access`;
    const server = app.getHttpServer();
    const granted = await request(server).post(path).set('Cookie', ownerCookie).send({ trainerId });
    expect(granted.status).toBe(200);
    expect(granted.body).toMatchObject({
      exerciseId: sharedId,
      trainerId,
      revokedAt: null,
    });
    expect(granted.body).not.toHaveProperty('email');
    expect(
      (await request(server).get(`/exercises/${sharedId}`).set('Cookie', trainerCookie)).status,
    ).toBe(200);

    const list = await request(server).get(path).set('Cookie', ownerCookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].trainerId).toBe(trainerId);
    const versionedPath = `/v1${path}`;
    const versioned = await request(server)
      .get(versionedPath)
      .set('Cookie', ownerCookie)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(versioned.body).toEqual(list.body);
    await request(server).get(versionedPath).expect(401);
    // A grant to view the exercise doesn't confer access to the owner's grant list.
    await request(server).get(versionedPath).set('Cookie', trainerCookie).expect(404);
    await request(server).get(versionedPath).set('Cookie', outsiderCookie).expect(404);
    await request(server).get(`/v2${path}`).set('Cookie', ownerCookie).expect(404);
    await request(server)
      .post(`/v2${path}`)
      .set('Cookie', ownerCookie)
      .send({ trainerId })
      .expect(404);
    await request(server).delete(`/v2${path}/${trainerId}`).set('Cookie', ownerCookie).expect(404);

    await request(server)
      .post(versionedPath)
      .set('Cookie', ownerCookie)
      .send({ trainerId })
      .expect('Cache-Control', 'no-store')
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ exerciseId: sharedId, trainerId, revokedAt: null }),
      );
    expect(
      await prisma.exerciseTrainerAccess.count({
        where: { exerciseId: sharedId, trainerId },
      }),
    ).toBe(1);

    await request(server)
      .delete(`${versionedPath}/${trainerId}`)
      .set('Cookie', ownerCookie)
      .expect('Cache-Control', 'no-store')
      .expect(204, '');
    const grantKey = { exerciseId_trainerId: { exerciseId: sharedId, trainerId } };
    const revoked = await prisma.exerciseTrainerAccess.findUniqueOrThrow({ where: grantKey });
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    await request(server).delete(`${path}/${trainerId}`).set('Cookie', ownerCookie).expect(204, '');
    expect(await prisma.exerciseTrainerAccess.findUniqueOrThrow({ where: grantKey })).toEqual(
      revoked,
    );
    expect(
      (await request(server).get(`/v1/exercises/${sharedId}`).set('Cookie', trainerCookie)).status,
    ).toBe(404);
    expect((await request(server).get(path).set('Cookie', ownerCookie)).body).toEqual([]);
    const empty = await request(server).get(versionedPath).set('Cookie', ownerCookie).expect(200);
    expect(empty.body).toEqual([]);

    expect(
      (await request(server).post(path).set('Cookie', ownerCookie).send({ trainerId })).status,
    ).toBe(200);
    expect(
      (await request(server).get(`/exercises/${sharedId}`).set('Cookie', trainerCookie)).status,
    ).toBe(200);
  });

  it('rejects a stale trainer grant after revocation while retaining own Athlete exercises', async () => {
    const server = app.getHttpServer();
    const own = await prisma.exercise.create({
      data: {
        name: `${base}-trainer-own-private`,
        source: 'ATHLETE_CUSTOM',
        createdById: trainerId,
        visibility: 'PRIVATE',
      },
      select: { id: true },
    });

    try {
      // The same identity can be an ATHLETE and an approved Trainer.
      await prisma.user.update({ where: { id: trainerId }, data: { role: 'ATHLETE' } });
      await prisma.trainerProfile.create({
        data: {
          userId: trainerId,
          isActive: true,
          approvedAt: new Date(),
          approvedById: ownerId,
        },
      });
      const approvedCookie = await login(`${base}-trainer@example.test`);

      const grant = await request(server)
        .post(`/exercises/${sharedId}/trainer-access`)
        .set('Cookie', ownerCookie)
        .send({ trainerId });
      expect(grant.status).toBe(200);
      expect(
        (await request(server).get(`/exercises/${sharedId}`).set('Cookie', approvedCookie)).status,
      ).toBe(200);

      // Simulate moderation between access-context lookup and the SQL read:
      // the relationship and grant remain ACTIVE, but TrainerProfile is revoked.
      const staleContext = { activeTrainerIds: [], activeAthleteIds: [ownerId] };
      await prisma.trainerProfile.update({
        where: { userId: trainerId },
        data: { isActive: false, revokedAt: new Date(), revokedById: ownerId },
      });
      const staleWhere = buildExerciseVisibilityWhere(
        { id: trainerId, role: 'ATHLETE' },
        staleContext,
      );
      const leaked = await prisma.exercise.findFirst({
        where: { AND: [{ id: sharedId }, staleWhere] },
        select: { id: true },
      });
      expect(leaked).toBeNull();
      expect(
        (await request(server).get(`/exercises/${sharedId}`).set('Cookie', approvedCookie)).status,
      ).toBe(404);
      expect(
        (await request(server).get(`/exercises/${own.id}`).set('Cookie', approvedCookie)).status,
      ).toBe(200);
      expect(
        await prisma.exerciseTrainerAccess.count({
          where: { exerciseId: sharedId, trainerId, revokedAt: null },
        }),
      ).toBe(1);
    } finally {
      await prisma.exercise.delete({ where: { id: own.id } });
      await prisma.trainerProfile.deleteMany({ where: { userId: trainerId } });
      await prisma.user.update({ where: { id: trainerId }, data: { role: 'TRAINER' } });
    }
  });

  it('rejects suspended requester relationship context and stale cross-account exercise reads', async () => {
    const repository = app.get(TrainerAthletesRepository);
    const custom = await prisma.exercise.create({
      data: {
        name: `${base}-trainer-custom-context`,
        source: 'TRAINER_CUSTOM',
        createdById: trainerId,
      },
      select: { id: true },
    });
    try {
      await prisma.exerciseTrainerAccess.upsert({
        where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
        create: { exerciseId: sharedId, trainerId },
        update: { revokedAt: null },
      });
      const trainerActor = { id: trainerId, role: 'TRAINER' as const };
      const athleteActor = { id: ownerId, role: 'ATHLETE' as const };
      const trainerContext = { activeTrainerIds: [], activeAthleteIds: [ownerId] };
      const athleteContext = { activeTrainerIds: [trainerId], activeAthleteIds: [] };
      const trainerWhere = {
        AND: [{ id: sharedId }, buildExerciseVisibilityWhere(trainerActor, trainerContext)],
      };
      const athleteWhere = {
        AND: [{ id: custom.id }, buildExerciseVisibilityWhere(athleteActor, athleteContext)],
      };
      expect(await repository.findActiveAthleteIdsForTrainer(trainerId)).toContain(ownerId);
      expect(await repository.findActiveTrainerIdsForAthlete(ownerId)).toContain(trainerId);
      expect(await prisma.exercise.findFirst({ where: trainerWhere })).not.toBeNull();
      expect(await prisma.exercise.findFirst({ where: athleteWhere })).not.toBeNull();

      await prisma.user.update({ where: { id: trainerId }, data: { status: 'SUSPENDED' } });
      expect(await repository.findActiveAthleteIdsForTrainer(trainerId)).toEqual([]);
      expect(await prisma.exercise.findFirst({ where: trainerWhere })).toBeNull();
      // The active athlete keeps existing collaboration rights when the other account is suspended.
      expect(await repository.findActiveTrainerIdsForAthlete(ownerId)).toContain(trainerId);
      expect(await prisma.exercise.findFirst({ where: athleteWhere })).not.toBeNull();

      await prisma.user.update({ where: { id: trainerId }, data: { status: 'ACTIVE' } });
      await prisma.user.update({ where: { id: ownerId }, data: { status: 'SUSPENDED' } });
      expect(await repository.findActiveTrainerIdsForAthlete(ownerId)).toEqual([]);
      expect(await prisma.exercise.findFirst({ where: athleteWhere })).toBeNull();
    } finally {
      await prisma.user.updateMany({
        where: { id: { in: [ownerId, trainerId] } },
        data: { status: 'ACTIVE' },
      });
      await prisma.exercise.delete({ where: { id: custom.id } });
    }
  });

  it('keeps Athlete collaboration access identical for legacy and approved Trainers', async () => {
    const exercises = app.get(ExercisesService);
    const relationships = app.get(TrainerAthletesService);
    const relationship = await prisma.trainerAthleteRelationship.create({
      data: {
        trainerId: otherTrainerId,
        athleteId: trainerId,
        initiatedById: trainerId,
        status: 'ACTIVE',
      },
    });
    const custom = await prisma.exercise.create({
      data: {
        name: `${base}-dual-role-collaboration`,
        source: 'TRAINER_CUSTOM',
        createdById: otherTrainerId,
      },
    });
    try {
      await prisma.exerciseTrainerAccess.upsert({
        where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
        create: { exerciseId: sharedId, trainerId },
        update: { revokedAt: null },
      });
      const legacyActor = { id: trainerId, role: 'TRAINER' as const };
      const legacyContext = await relationships.getExerciseAccessContext(legacyActor);
      expect(legacyContext.activeTrainerIds).toContain(otherTrainerId);
      expect(legacyContext.activeAthleteIds).toContain(ownerId);
      const query = { page: 1, limit: 10, search: custom.name };
      expect(await exercises.findMany(legacyActor, query, legacyContext)).toMatchObject({
        data: [{ id: custom.id }],
        meta: { total: 1 },
      });
      expect(await exercises.findOne(custom.id, legacyActor, legacyContext)).toMatchObject({
        id: custom.id,
      });
      expect(
        await exercises.findAvailableForWorkout(legacyActor, [custom.id], legacyContext),
      ).toHaveLength(1);
      expect(await exercises.findOne(sharedId, legacyActor, legacyContext)).toMatchObject({
        id: sharedId,
      });

      await prisma.user.update({ where: { id: trainerId }, data: { role: 'ATHLETE' } });
      await prisma.trainerProfile.create({
        data: { userId: trainerId, isActive: true, approvedAt: new Date(), approvedById: ownerId },
      });
      const approvedActor = { id: trainerId, role: 'ATHLETE' as const };
      const approvedContext = await relationships.getExerciseAccessContext(approvedActor);
      expect(approvedContext).toEqual(legacyContext);
      expect(await exercises.findOne(custom.id, approvedActor, approvedContext)).toMatchObject({
        id: custom.id,
      });
      expect(await exercises.findOne(sharedId, approvedActor, approvedContext)).toMatchObject({
        id: sharedId,
      });

      // A revoked Trainer keeps Athlete-side access but loses Trainer-side grants.
      await prisma.trainerProfile.update({
        where: { userId: trainerId },
        data: { isActive: false, revokedAt: new Date(), revokedById: ownerId },
      });
      await prisma.user.update({ where: { id: trainerId }, data: { role: 'TRAINER' } });
      expect(await exercises.findOne(custom.id, legacyActor, legacyContext)).toMatchObject({
        id: custom.id,
      });
      await expect(exercises.findOne(sharedId, legacyActor, legacyContext)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await prisma.trainerAthleteRelationship.update({
        where: { id: relationship.id },
        data: { status: 'TERMINATED', endedAt: new Date(), endedById: trainerId },
      });
      await expect(exercises.findOne(custom.id, legacyActor, legacyContext)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(await exercises.findMany(legacyActor, query, legacyContext)).toMatchObject({
        data: [],
        meta: { total: 0 },
      });
    } finally {
      await prisma.trainerProfile.deleteMany({ where: { userId: trainerId } });
      await prisma.user.update({ where: { id: trainerId }, data: { role: 'TRAINER' } });
      await prisma.exercise.delete({ where: { id: custom.id } });
      await prisma.trainerAthleteRelationship.delete({ where: { id: relationship.id } });
    }
  });

  it.each(['ATHLETE_CUSTOM', 'TRAINER_CUSTOM'] as const)(
    'rechecks current ownership eligibility for %s list, detail and workout selection',
    async (source) => {
      const service = app.get(ExercisesService);
      const name = `${base}-own-current-${source}`;
      const own = await prisma.exercise.create({
        data: {
          name,
          source,
          createdById: trainerId,
          visibility: source === 'ATHLETE_CUSTOM' ? 'PRIVATE' : null,
        },
        select: { id: true },
      });
      const actor = { id: trainerId, role: 'TRAINER' as const };
      const access = { activeTrainerIds: [], activeAthleteIds: [] };
      const query = { page: 1, limit: 10, search: name };
      try {
        await prisma.trainerProfile.create({
          data: {
            userId: trainerId,
            isActive: false,
            approvedAt: new Date(),
            approvedById: ownerId,
          },
        });
        // Revoked Trainer remains an active Athlete and retains their own exercises.
        expect(await service.findOne(own.id, actor, access)).toMatchObject({ id: own.id });
        expect(await service.findMany(actor, query, access)).toMatchObject({
          data: [{ id: own.id }],
          meta: { total: 1 },
        });
        expect(await service.findAvailableForWorkout(actor, [own.id], access)).toHaveLength(1);

        for (const change of [
          { status: 'SUSPENDED' as const },
          { status: 'ACTIVE' as const, role: 'ADMIN' as const },
        ]) {
          await prisma.user.update({ where: { id: trainerId }, data: change });
          await expect(service.findOne(own.id, actor, access)).rejects.toBeInstanceOf(
            NotFoundException,
          );
          expect(await service.findMany(actor, query, access)).toMatchObject({
            data: [],
            meta: { total: 0 },
          });
          await expect(service.findAvailableForWorkout(actor, [own.id], access)).rejects.toThrow(
            'One or more exercises are not available',
          );
          // Public catalog remains public even with a stale actor.
          expect(await service.findOne(globalId, actor, access)).toMatchObject({ id: globalId });
        }
      } finally {
        await prisma.user.update({
          where: { id: trainerId },
          data: { status: 'ACTIVE', role: 'TRAINER' },
        });
        await prisma.trainerProfile.deleteMany({ where: { userId: trainerId } });
        await prisma.exercise.delete({ where: { id: own.id } });
      }
    },
  );

  it('denies stale owner grants, lists and revocations after suspension or Admin promotion', async () => {
    const repository = app.get(ExerciseTrainerAccessRepository);
    const grant = await repository.grant(sharedId, ownerId, trainerId);
    expect(grant.status).toBe('GRANTED');
    const before = await prisma.exerciseTrainerAccess.findUniqueOrThrow({
      where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
    });
    try {
      for (const change of [
        { status: 'SUSPENDED' as const },
        { status: 'ACTIVE' as const, role: 'ADMIN' as const },
      ]) {
        await prisma.user.update({ where: { id: ownerId }, data: change });
        await expect(repository.grant(sharedId, ownerId, trainerId)).resolves.toEqual({
          status: 'NOT_FOUND',
        });
        await expect(repository.list(sharedId, ownerId)).resolves.toBeNull();
        await expect(repository.revoke(sharedId, ownerId, trainerId)).resolves.toBe(false);
        expect(
          await prisma.exerciseTrainerAccess.findUniqueOrThrow({
            where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
          }),
        ).toEqual(before);
      }
    } finally {
      await prisma.user.update({
        where: { id: ownerId },
        data: { status: 'ACTIVE', role: 'ATHLETE' },
      });
    }
  });

  it('fails closed without waiting on a concurrent owner suspension', async () => {
    const repository = app.get(ExerciseTrainerAccessRepository);
    expect((await repository.grant(sharedId, ownerId, trainerId)).status).toBe('GRANTED');
    try {
      await prisma.$transaction(
        async (tx) => {
          await tx.user.update({ where: { id: ownerId }, data: { status: 'SUSPENDED' } });
          await expect(repository.grant(sharedId, ownerId, trainerId)).resolves.toEqual({
            status: 'NOT_FOUND',
          });
          await expect(repository.revoke(sharedId, ownerId, trainerId)).resolves.toBe(false);
          expect(
            await tx.exerciseTrainerAccess.findUniqueOrThrow({
              where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
            }),
          ).toMatchObject({ revokedAt: null });
        },
        { timeout: 10_000 },
      );
      await expect(repository.list(sharedId, ownerId)).resolves.toBeNull();
    } finally {
      await prisma.user.update({ where: { id: ownerId }, data: { status: 'ACTIVE' } });
    }
  });

  it('denies new grants to suspended or revoked trainers without preventing cleanup', async () => {
    const repository = app.get(ExerciseTrainerAccessRepository);
    expect((await repository.grant(sharedId, ownerId, trainerId)).status).toBe('GRANTED');
    const before = await prisma.exerciseTrainerAccess.findUniqueOrThrow({
      where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
    });
    try {
      await prisma.user.update({ where: { id: trainerId }, data: { status: 'SUSPENDED' } });
      await expect(repository.grant(sharedId, ownerId, trainerId)).resolves.toEqual({
        status: 'NO_ACTIVE_RELATIONSHIP',
      });
      await prisma.user.update({ where: { id: trainerId }, data: { status: 'ACTIVE' } });
      await prisma.trainerProfile.create({
        data: { userId: trainerId, isActive: true, approvedAt: new Date(), approvedById: ownerId },
      });
      await prisma.$transaction(
        async (tx) => {
          await tx.trainerProfile.update({
            where: { userId: trainerId },
            data: { isActive: false, revokedAt: new Date(), revokedById: ownerId },
          });
          await expect(repository.grant(sharedId, ownerId, trainerId)).resolves.toEqual({
            status: 'NO_ACTIVE_RELATIONSHIP',
          });
        },
        { timeout: 10_000 },
      );
      await expect(repository.grant(sharedId, ownerId, trainerId)).resolves.toEqual({
        status: 'NO_ACTIVE_RELATIONSHIP',
      });
      expect(
        await prisma.exerciseTrainerAccess.findUniqueOrThrow({
          where: { exerciseId_trainerId: { exerciseId: sharedId, trainerId } },
        }),
      ).toEqual(before);
      // The owner can still inspect and revoke an existing dormant grant.
      expect(await repository.list(sharedId, ownerId)).toHaveLength(1);
      await expect(repository.revoke(sharedId, ownerId, trainerId)).resolves.toBe(true);
      expect(await repository.list(sharedId, ownerId)).toEqual([]);
    } finally {
      await prisma.trainerProfile.deleteMany({ where: { userId: trainerId } });
      await prisma.user.update({ where: { id: trainerId }, data: { status: 'ACTIVE' } });
    }
  });

  it('revokes all grants when visibility becomes PRIVATE', async () => {
    const server = app.getHttpServer();
    const path = `/exercises/${sharedId}/trainer-access`;
    expect(
      (await request(server).post(path).set('Cookie', ownerCookie).send({ trainerId })).status,
    ).toBe(200);

    const hidden = await request(server)
      .patch(`/v1/exercises/${sharedId}`)
      .set('Cookie', ownerCookie)
      .send({ visibility: 'PRIVATE' });
    expect(hidden.status).toBe(200);
    expect(
      (await request(server).get(`/exercises/${sharedId}`).set('Cookie', trainerCookie)).status,
    ).toBe(404);
    expect(
      await prisma.exerciseTrainerAccess.count({
        where: { exerciseId: sharedId, trainerId, revokedAt: null },
      }),
    ).toBe(0);

    expect(
      (await request(server).post(path).set('Cookie', ownerCookie).send({ trainerId })).status,
    ).toBe(409);
  });

  it('terminating a relationship revokes grants and prevents re-grant', async () => {
    const server = app.getHttpServer();
    const path = `/exercises/${sharedId}/trainer-access`;
    expect(
      (await request(server).post(path).set('Cookie', ownerCookie).send({ trainerId })).status,
    ).toBe(200);

    const termination = await request(server)
      .post(`/trainer-athletes/${relationshipId}/terminate`)
      .set('Cookie', ownerCookie)
      .send({});
    expect(termination.status).toBe(200);

    expect(
      await prisma.exerciseTrainerAccess.count({
        where: { exerciseId: sharedId, trainerId, revokedAt: null },
      }),
    ).toBe(0);
    expect(
      (await request(server).get(`/exercises/${sharedId}`).set('Cookie', trainerCookie)).status,
    ).toBe(404);
    expect(
      (await request(server).post(path).set('Cookie', ownerCookie).send({ trainerId })).status,
    ).toBe(409);
    expect((await request(server).get(path).set('Cookie', ownerCookie)).body).toEqual([]);
  });
});
