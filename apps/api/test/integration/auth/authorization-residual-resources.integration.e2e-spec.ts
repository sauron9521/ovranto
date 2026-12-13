import { randomUUID } from 'node:crypto';

import { SessionService, TokenService } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { enableUriVersioning } from '#common/http/uri-versioning';
import { BodyMeasurementOwnerAuthorizationPolicy } from '#interfaces/athlete/body-measurements/policies/body-measurement-owner-authorization.policy';
import { ExerciseActorAuthorizationPolicy } from '#interfaces/shared/exercises/policies/exercise-actor-authorization.policy';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { compareAuthorizationResponses } from './authorization-http-parity.js';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('AUTHZ09 residual private resources: $mode', ({ candidate }) => {
  const owner = randomUUID();
  const foreign = randomUUID();
  const dictionarySlug = 'authz-' + randomUUID();
  let app: INestApplication;
  let db: PrismaService;
  let ownerCookie: string;
  let foreignBearer: string;
  let ownerBearer: string;

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Expected disposable loopback PostgreSQL');
    const { AppModule } = await import('../../../src/app.module.js');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication({ logger: false });
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    db = app.get<PrismaService>(PrismaService);
    await db.user.createMany({
      data: [owner, foreign].map((id) => ({
        id,
        email: 'authz-residual-' + id + '@example.test',
        passwordHash: 'fixture-only',
        role: 'ATHLETE',
      })),
    });
    await db.muscleGroup.create({ data: { slug: dictionarySlug, name: dictionarySlug } });
    ownerCookie = (await app.get(SessionService).create(owner)).cookie.split(';')[0]!;
    ownerBearer = 'Bearer ' + (await app.get(TokenService).issue(owner)).accessToken;
    foreignBearer = 'Bearer ' + (await app.get(TokenService).issue(foreign)).accessToken;
  }, 30_000);

  afterAll(async () => {
    try {
      if (db) {
        for (const id of [owner, foreign]) {
          await app.get(TokenService).revokeAll(id);
          await app.get(SessionService).revokeAll(id);
        }
        await db.bodyMeasurement.deleteMany({ where: { userId: { in: [owner, foreign] } } });
        await db.exercise.deleteMany({ where: { createdById: owner } });
        await db.trainerProfile.deleteMany({ where: { userId: owner } });
        await db.muscleGroup.deleteMany({ where: { slug: dictionarySlug } });
        await db.user.deleteMany({ where: { id: { in: [owner, foreign] } } });
      }
    } finally {
      await app?.close();
    }
  }, 30_000);

  it('preserves measurement owner isolation, validation order and committed writes', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const policy = vi.spyOn(
      app.get(BodyMeasurementOwnerAuthorizationPolicy),
      'requireAccessOwnMeasurements',
    );
    const check = (id: string) => {
      expect(policy).toHaveBeenCalledExactlyOnceWith({ id });
      policy.mockClear();
    };
    try {
      for (const prefix of ['', '/v1']) {
        const path = prefix + '/body-measurements';
        await compare(() => http.post(path).send({ weightKg: 80 }), 401, 'guard');
        await compare(
          () => http.post(path).set('Cookie', ownerCookie).send({ weightKg: -1 }),
          400,
          'handler',
        );
        expect(policy).not.toHaveBeenCalled();
        const response = await http
          .post(path)
          .set('Cookie', ownerCookie)
          .send({
            weightKg: 80,
            measuredAt: '2026-01-01T10:00:00.000Z',
          })
          .expect(201);
        check(owner);
        const id = response.body.id as string;
        const read = () => db.bodyMeasurement.findUniqueOrThrow({ where: { id } });
        const initial = await read();
        expect(initial.userId).toBe(owner);
        await compare(
          () => http.get(path + '/' + id).set('Authorization', ownerBearer),
          200,
          'handler',
          () => check(owner),
        );
        await compare(
          () => http.get(path).set('Authorization', foreignBearer),
          200,
          'handler',
          (res) => {
            expect(res.body.data).toEqual([]);
            check(foreign);
          },
        );
        for (const target of [id, randomUUID()]) {
          await compare(
            () => http.get(path + '/' + target).set('Authorization', foreignBearer),
            404,
            'handler',
            () => check(foreign),
          );
          await compare(
            () =>
              http
                .patch(path + '/' + target)
                .set('Authorization', foreignBearer)
                .send({ weightKg: 90 }),
            404,
            'handler',
            () => check(foreign),
          );
          await compare(
            () => http.delete(path + '/' + target).set('Authorization', foreignBearer),
            404,
            'handler',
            () => check(foreign),
          );
        }
        expect(await read()).toEqual(initial);
        const stats = await http
          .get(path + '/statistics?metric=weightKg')
          .set('Authorization', foreignBearer)
          .expect(200);
        expect(stats.body.series).toEqual([]);
        expect(stats.body.latest).toBeNull();
        check(foreign);
        await http
          .patch(path + '/' + id)
          .set('Authorization', ownerBearer)
          .send({ weightKg: 81 })
          .expect(200);
        check(owner);
        expect(Number((await read()).weightKg)).toBe(81);
        await http
          .delete(path + '/' + id)
          .set('Cookie', ownerCookie)
          .expect(204);
        check(owner);
        expect(await db.bodyMeasurement.findUnique({ where: { id } })).toBeNull();
      }
    } finally {
      policy.mockRestore();
    }
  }, 30_000);

  it('preserves exercise actor admission, private ownership and live Trainer capability', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const policy = vi.spyOn(app.get(ExerciseActorAuthorizationPolicy), 'requireAccessAsActor');
    const check = (id: string) => {
      expect(policy).toHaveBeenCalledExactlyOnceWith({ id, role: 'ATHLETE' });
      policy.mockClear();
    };
    const payload = {
      muscleGroups: [{ slug: dictionarySlug, role: 'PRIMARY' }],
      equipment: [],
    };
    try {
      for (const prefix of ['', '/v1']) {
        const path = prefix + '/exercises';
        const name = 'AUTHZ private ' + randomUUID();
        await compare(() => http.post(path).send({ ...payload, name }), 401, 'guard');
        await compare(
          () =>
            http
              .post(path)
              .set('Cookie', ownerCookie)
              .send({ ...payload, name, createdById: foreign }),
          400,
          'handler',
        );
        expect(policy).not.toHaveBeenCalled();
        const created = await http
          .post(path)
          .set('Authorization', ownerBearer)
          .send({ ...payload, name, visibility: 'PRIVATE' })
          .expect(201);
        check(owner);
        expect(created.body).toMatchObject({
          source: 'ATHLETE_CUSTOM',
          visibility: 'PRIVATE',
          createdById: owner,
        });
        const id = created.body.id as string;
        const read = () => db.exercise.findUniqueOrThrow({ where: { id } });
        const initial = await read();
        await compare(() => http.get(path + '/' + id), 404, 'handler');
        await compare(
          () => http.get(path + '/' + id).set('Authorization', foreignBearer),
          404,
          'handler',
        );
        for (const target of [id, randomUUID()]) {
          await compare(
            () =>
              http
                .patch(path + '/' + target)
                .set('Authorization', foreignBearer)
                .send({ name: 'Unauthorized change' }),
            404,
            'handler',
            () => check(foreign),
          );
          await compare(
            () => http.delete(path + '/' + target).set('Authorization', foreignBearer),
            404,
            'handler',
            () => check(foreign),
          );
        }
        expect(await read()).toEqual(initial);
        const updated = await http
          .patch(path + '/' + id)
          .set('Cookie', ownerCookie)
          .send({ name: name + ' updated' })
          .expect(200);
        check(owner);
        expect(updated.body.name).toBe(name + ' updated');
        await http
          .delete(path + '/' + id)
          .set('Cookie', ownerCookie)
          .expect(200);
        check(owner);
        expect((await read()).isArchived).toBe(true);
        await compare(() => http.get(path + '/' + id).set('Cookie', ownerCookie), 404, 'handler');
      }
      await db.trainerProfile.create({
        data: { userId: owner, isActive: true, approvedAt: new Date(), approvedById: owner },
      });
      const trainer = await http
        .post('/v1/exercises')
        .set('Cookie', ownerCookie)
        .send({ ...payload, name: 'AUTHZ trainer ' + randomUUID(), creationScope: 'TRAINER' })
        .expect(201);
      check(owner);
      expect(trainer.body).toMatchObject({ source: 'TRAINER_CUSTOM', createdById: owner });
      await db.trainerProfile.update({
        where: { userId: owner },
        data: { isActive: false, revokedAt: new Date(), revokedById: owner },
      });
      const revokedName = 'AUTHZ revoked ' + randomUUID();
      for (const prefix of ['', '/v1']) {
        await compare(
          () =>
            http
              .post(prefix + '/exercises')
              .set('Authorization', ownerBearer)
              .send({ ...payload, name: revokedName, creationScope: 'TRAINER' }),
          403,
          'handler',
          () => check(owner),
        );
      }
      expect(await db.exercise.count({ where: { name: revokedName, createdById: owner } })).toBe(0);
    } finally {
      policy.mockRestore();
    }
  }, 30_000);
});
