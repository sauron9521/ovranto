import { enableUriVersioning } from '#common/http/uri-versioning';
import { createHash, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';

import { ConfigModule, ConfigService } from '@nestjs/config';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';

import request from 'supertest';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { AdminMfaEnrollmentService } from '../../../src/core/authentication/services/admin-mfa-enrollment.service.js';
import { AdminMfaChallengeService } from '../../../src/core/authentication/services/admin-mfa-challenge.service.js';
import { LegacyAdminCatalogSessionAuthority } from '#core/authentication/public-api';
import { codeAt, confirmPreviousTotpStep } from '../../utility/totp-code.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Exercises (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let passwordHasher: PasswordHasher;

  let ownerId: string;

  let ownerCookie: string;
  let otherAthleteCookie: string;

  let globalExerciseId: string;
  let privateExerciseId: string;
  let createdExerciseId: string;

  const userIds: string[] = [];
  const exerciseIds: string[] = [];

  const password = 'StrongPassword123!';

  const ownerEmail = `exercise-owner-${randomUUID()}@example.com`;
  const otherEmail = `exercise-other-${randomUUID()}@example.com`;

  const globalSlug = `e2e-global-${randomUUID()}`;
  const globalName = 'E2E Global Bench Press';

  const privateName = 'E2E Private Exercise';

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

  beforeAll(async () => {
    // Never allow these tests to connect to the development database.
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Authorization rehearsal requires disposable loopback PostgreSQL');

    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      // APP_GUARD uses the existing ThrottlerGuard provider; override its DI
      // provider so this suite verifies exercise authorization, not rate budgets.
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

    // Create test users.
    const passwordHash = await passwordHasher.hash(password);

    const owner = await prisma.user.create({
      data: {
        email: ownerEmail,
        passwordHash,
        role: 'ATHLETE',
      },
      select: { id: true },
    });

    ownerId = owner.id;
    userIds.push(owner.id);

    const otherAthlete = await prisma.user.create({
      data: {
        email: otherEmail,
        passwordHash,
        role: 'ATHLETE',
      },
      select: { id: true },
    });

    userIds.push(otherAthlete.id);

    // Prepare dictionary records.
    await prisma.muscleGroup.upsert({
      where: { slug: 'chest' },
      update: {},
      create: {
        name: 'Chest',
        slug: 'chest',
      },
    });

    await prisma.equipment.upsert({
      where: { slug: 'barbell' },
      update: {},
      create: {
        name: 'Barbell',
        slug: 'barbell',
      },
    });

    // Create a global exercise.
    const globalExercise = await prisma.exercise.create({
      data: {
        slug: globalSlug,
        name: globalName,
        source: 'GLOBAL',
        exerciseType: 'STRENGTH',

        muscleGroups: {
          create: [
            {
              role: 'PRIMARY',
              muscleGroup: {
                connect: { slug: 'chest' },
              },
            },
          ],
        },

        equipment: {
          create: [
            {
              equipment: {
                connect: { slug: 'barbell' },
              },
            },
          ],
        },
      },
      select: { id: true },
    });

    globalExerciseId = globalExercise.id;
    exerciseIds.push(globalExercise.id);

    // Create another athlete's private exercise.
    const privateExercise = await prisma.exercise.create({
      data: {
        name: privateName,
        source: 'ATHLETE_CUSTOM',
        visibility: 'PRIVATE',
        exerciseType: 'STRENGTH',

        createdBy: {
          connect: { id: otherAthlete.id },
        },

        muscleGroups: {
          create: [
            {
              role: 'PRIMARY',
              muscleGroup: {
                connect: { slug: 'chest' },
              },
            },
          ],
        },
      },
      select: { id: true },
    });

    privateExerciseId = privateExercise.id;
    exerciseIds.push(privateExercise.id);

    // Authenticate both athletes.
    ownerCookie = await login(ownerEmail);
    otherAthleteCookie = await login(otherEmail);
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma) {
        // Remove workouts referencing these exercises before cleaning sources.
        if (userIds.length > 0) {
          await prisma.workout.deleteMany({
            where: { athleteId: { in: userIds } },
          });
        }
        // Remove exercises before removing their owners.
        if (exerciseIds.length > 0) {
          await prisma.exercise.deleteMany({
            where: {
              id: { in: exerciseIds },
            },
          });
        }

        if (userIds.length > 0) {
          await prisma.user.deleteMany({
            where: {
              id: { in: userIds },
            },
          });
        }
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  describe('GET /exercises', () => {
    it('should return global exercises to guests', async () => {
      const response = await request(app!.getHttpServer()).get('/exercises').query({
        search: globalName,
      });

      expect(response.status).toBe(200);

      const ids = response.body.data.map((exercise: { id: string }) => exercise.id);

      expect(ids).toContain(globalExerciseId);
      expect(ids).not.toContain(privateExerciseId);
    });
  });

  describe('GET /exercises/muscle-groups and /exercises/equipment', () => {
    it('returns seeded taxonomy as minimal sorted public records for guests', async () => {
      for (const [path, slug] of [
        ['/exercises/muscle-groups', 'chest'],
        ['/exercises/equipment', 'barbell'],
      ]) {
        const response = await request(app!.getHttpServer()).get(path);
        expect(response.status).toBe(200);
        expect(response.body).toEqual(expect.arrayContaining([expect.objectContaining({ slug })]));
        for (const item of response.body as Array<Record<string, unknown>>) {
          expect(Object.keys(item).sort()).toEqual(['id', 'name', 'slug']);
        }

        const ids = response.body.map((item: { id: string }) => item.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
    });

    it('serves the same taxonomy on the v1 path and rejects an unsupported major', async () => {
      const server = app!.getHttpServer();
      const legacy = await request(server).get('/exercises/muscle-groups').expect(200);
      await request(server).get('/v1/exercises/muscle-groups').expect(200, legacy.body);
      await request(server)
        .get('/v1/exercises/muscle-groups')
        .set('Cookie', ownerCookie)
        .expect(200, legacy.body);
      await request(server).get('/v2/exercises/muscle-groups').expect(404);
      await request(server).get('/health/live').expect(200);
      await request(server).get('/v1/health/live').expect(404);
    });

    it('returns the same public taxonomy for signed-in athletes', async () => {
      const [guest, authenticated] = await Promise.all([
        request(app!.getHttpServer()).get('/exercises/muscle-groups'),
        request(app!.getHttpServer()).get('/exercises/muscle-groups').set('Cookie', ownerCookie),
      ]);
      expect(guest.status).toBe(200);
      expect(authenticated.status).toBe(200);
      expect(authenticated.body).toEqual(guest.body);
    });
  });

  describe('GET /exercises/:id', () => {
    it('should return a global exercise to guests', async () => {
      const response = await request(app!.getHttpServer()).get(`/exercises/${globalExerciseId}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(globalExerciseId);
    });

    it('should hide private exercises from guests', async () => {
      const response = await request(app!.getHttpServer()).get(`/exercises/${privateExerciseId}`);

      expect(response.status).toBe(404);
    });

    it('should hide another athlete private exercise', async () => {
      const response = await request(app!.getHttpServer())
        .get(`/exercises/${privateExerciseId}`)
        .set('Cookie', ownerCookie);

      expect(response.status).toBe(404);
    });

    it('should reject an invalid UUID', async () => {
      const response = await request(app!.getHttpServer()).get('/exercises/not-a-valid-uuid');

      expect(response.status).toBe(400);
    });
  });

  describe.each(['', '/v1'])('PATCH/DELETE %s/exercises/:id anti-enumeration', (prefix) => {
    it.each(['patch', 'delete'] as const)(
      'returns indistinguishable 404 error details for foreign private and unknown ids on %s',
      async (method) => {
        const missingId = randomUUID();
        const perform = (id: string) =>
          method === 'patch'
            ? request(app!.getHttpServer())
                .patch(`${prefix}/exercises/${id}`)
                .set('Cookie', ownerCookie)
                .send({ name: 'Unauthorized change' })
            : request(app!.getHttpServer())
                .delete(`${prefix}/exercises/${id}`)
                .set('Cookie', ownerCookie);

        const [foreign, missing] = await Promise.all([
          perform(privateExerciseId),
          perform(missingId),
        ]);
        for (const response of [foreign, missing]) {
          expect(response.status).toBe(404);
          expect(response.body).toMatchObject({
            statusCode: 404,
            code: 'NOT_FOUND',
            message: 'Exercise not found',
          });
          expect(response.headers['cache-control']).toBe('no-store');
          expect(response.headers['x-request-id']).toBe(response.body.requestId);
          expect(JSON.stringify(response.body)).not.toContain(privateName);
        }
        expect(foreign.body.code).toBe(missing.body.code);
        expect(foreign.body.message).toBe(missing.body.message);

        const preserved = await prisma.exercise.findUniqueOrThrow({
          where: { id: privateExerciseId },
          select: { name: true, isArchived: true },
        });
        expect(preserved).toEqual({ name: privateName, isArchived: false });
      },
    );

    it.each(['patch', 'delete'] as const)(
      'keeps global exercises visible but rejects non-admin management with 403 on %s',
      async (method) => {
        const response =
          method === 'patch'
            ? await request(app!.getHttpServer())
                .patch(`${prefix}/exercises/${globalExerciseId}`)
                .set('Cookie', ownerCookie)
                .send({ name: 'Unauthorized global update' })
            : await request(app!.getHttpServer())
                .delete(`${prefix}/exercises/${globalExerciseId}`)
                .set('Cookie', ownerCookie);
        expect(response.status).toBe(403);
        expect(response.body.code).toBe('FORBIDDEN');
        expect(response.headers['cache-control']).toBe('no-store');
      },
    );
  });

  it('requires authentication and a trusted cookie origin for both catalog write URI forms', async () => {
    const http = request(app!.getHttpServer());
    for (const [method, path, body] of [
      [
        'post',
        '/exercises',
        {
          name: 'Unauthorized Exercise',
          muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
          equipment: [],
        },
      ],
      ['patch', `/exercises/${globalExerciseId}`, { name: 'Unauthorized change' }],
      ['delete', `/exercises/${globalExerciseId}`, {}],
    ] as const) {
      for (const uri of [path, '/v1' + path]) {
        await http[method](uri).send(body).expect(401);
        await http[method](uri)
          .set('Cookie', ownerCookie)
          .set('Origin', 'https://untrusted.example.test')
          .send(body)
          .expect(401);
      }
      await http[method]('/v2' + path)
        .set('Cookie', ownerCookie)
        .send(body)
        .expect(404);
    }
  });

  it('fences GLOBAL writes through ordinary cookie and bearer while leaving ordinary admission and public reads intact', async () => {
    const email = `br50-admin-${randomUUID()}@example.test`;
    const admin = await prisma.user.create({
      data: {
        email,
        role: 'ADMIN',
        passwordHash: await passwordHasher.hash(password),
      },
    });
    userIds.push(admin.id);
    const cookie = await login(email);
    const token = (
      await request(app!.getHttpServer()).post('/auth/token').send({ email, password }).expect(200)
    ).body.accessToken as string;
    const server = app!.getHttpServer();
    const payload = { muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }], equipment: [] };
    const saved = await prisma.exercise.findUniqueOrThrow({ where: { id: globalExerciseId } });
    const accessors = [
      { path: '/exercises', auth: (req: request.Test) => req.set('Cookie', cookie) },
      {
        path: '/v1/exercises',
        auth: (req: request.Test) => req.set('Authorization', 'Bearer ' + token),
      },
    ];
    try {
      const verify = async (allowed: boolean, state: string) => {
        for (const { path, auth } of accessors) {
          const created = await auth(request(server).post(path)).send({
            ...payload,
            name: `BR50 ${state} ${randomUUID()}`,
          });
          expect(created.status).toBe(allowed ? 201 : 403);
          const id = allowed ? (created.body.id as string) : globalExerciseId;
          if (allowed) {
            exerciseIds.push(id);
            expect(created.body.source).toBe('GLOBAL');
          }
          await auth(request(server).patch(path + '/' + id))
            .send({ name: 'BR50 changed' })
            .expect(allowed ? 200 : 403);
          await auth(request(server).delete(path + '/' + id)).expect(allowed ? 200 : 403);
        }
      };
      await verify(false, 'missing');
      await prisma.adminMembership.create({
        data: { userId: admin.id, origin: 'LEGACY_ADMIN_INVENTORY' },
      });
      await verify(false, 'pending');
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: {
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: ownerId,
        },
      });
      await verify(false, 'super-admin');
      await prisma.adminMembership.update({ where: { userId: admin.id }, data: { role: 'ADMIN' } });
      await verify(false, 'admin');
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: { role: 'MODERATOR' },
      });
      await verify(false, 'moderator');
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: { status: 'REVOKED', revokedAt: new Date(), revokedById: ownerId },
      });
      await verify(false, 'revoked');
      expect(await prisma.exercise.findUniqueOrThrow({ where: { id: globalExerciseId } })).toEqual(
        saved,
      );
      await request(server).get('/users/me').set('Cookie', cookie).expect(200);
      await request(server)
        .get('/users/me')
        .set('Authorization', 'Bearer ' + token)
        .expect(200);
      await request(server)
        .get('/exercises/' + globalExerciseId)
        .expect(200);
      // Even a permitted active SUPER_ADMIN cannot manage custom data.
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: { status: 'ACTIVE', role: 'SUPER_ADMIN', revokedAt: null, revokedById: null },
      });
      // Former personal ownership cannot become an Admin bypass; same 404 as unknown.
      for (const source of ['ATHLETE_CUSTOM', 'TRAINER_CUSTOM'] as const) {
        const former = await prisma.exercise.create({
          data: {
            name: 'Former custom ' + randomUUID(),
            source,
            createdById: admin.id,
            exerciseType: 'STRENGTH',
            ...(source === 'ATHLETE_CUSTOM' ? { visibility: 'PRIVATE' as const } : {}),
          },
        });
        exerciseIds.push(former.id);
        for (const { path, auth } of accessors) {
          await auth(request(server).patch(path + '/' + former.id))
            .send({ name: 'Forbidden' })
            .expect(404);
          await auth(request(server).delete(path + '/' + former.id)).expect(404);
        }
        expect(await prisma.exercise.findUniqueOrThrow({ where: { id: former.id } })).toEqual(
          former,
        );
      }
      expect(
        await prisma.exercise.count({ where: { createdById: admin.id, source: 'GLOBAL' } }),
      ).toBe(0);
    } finally {
      await prisma.adminMembership.deleteMany({ where: { userId: admin.id } });
    }
  }, 30_000);

  it('requires a real, exact Admin TOTP cookie for GLOBAL mutations on both URI versions', async () => {
    const config = app!.get(ConfigService);
    const previous = config.get('MFA_ENCRYPTION_KEYS');
    const origin = new URL(config.get('ADMIN_APP_URL') ?? config.getOrThrow('APP_URL')).origin;
    const email = 'br51-admin-' + randomUUID() + '@example.test';
    const admin = await prisma.user.create({
      data: { email, role: 'ADMIN', passwordHash: await passwordHasher.hash(password) },
    });
    userIds.push(admin.id);
    const server = app!.getHttpServer();
    const body = {
      name: 'BR51 ' + randomUUID(),
      muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
      equipment: [],
    };
    const before = await prisma.exercise.findUniqueOrThrow({ where: { id: globalExerciseId } });
    const ordinary = await login(email);
    const bearer = (await request(server).post('/auth/token').send({ email, password }).expect(200))
      .body.accessToken as string;
    const cookieFor = (token: string) => '__Host-admin-sid=' + token;
    const authority = app!.get(LegacyAdminCatalogSessionAuthority);
    try {
      config.set(
        'MFA_ENCRYPTION_KEYS',
        createHash('sha256').update('br51 test-only MFA').digest('base64url'),
      );
      const passwordOnly = await app!
        .get(AdminCookieAuthService)
        .sessions.create(admin.id, { metadata: { purpose: 'admin' } });
      const passwordCookie = cookieFor(passwordOnly.token);
      await request(server)
        .post('/admin/exercises')
        .set('Origin', origin)
        .set('Cookie', passwordCookie)
        .send(body)
        .expect(403);
      const enrollment = app!.get(AdminMfaEnrollmentService);
      const actor = { userId: admin.id, sessionId: passwordOnly.session.id };
      const started = await enrollment.begin(actor, password);
      const confirmed = await confirmPreviousTotpStep(started.secret, (code) =>
        enrollment.confirm(actor, code),
      );
      expect(confirmed).toBeTruthy();
      const challenge = app!.get(AdminMfaChallengeService);
      const pending = (await challenge.begin(admin.id, password))!;
      expect(pending).toBeTruthy();
      await request(server)
        .post('/admin/exercises')
        .set('Origin', origin)
        .set('Cookie', cookieFor(pending.token))
        .send(body)
        .expect(401);
      const verified = (await challenge.complete(pending.token, { code: codeAt(started.secret) }))!;
      expect(verified).toBeTruthy();
      const cookie = cookieFor(verified.token);
      const sessionId = verified.session.id;
      const auth = (req: request.Test) => req.set('Origin', origin).set('Cookie', cookie);
      for (const prefix of ['', '/v1']) {
        const route = prefix + '/admin/exercises';
        await request(server)
          .post(route)
          .set('Origin', origin)
          .set('Cookie', ordinary)
          .send(body)
          .expect(401);
        await request(server)
          .post(route)
          .set('Origin', origin)
          .set('Authorization', 'Bearer ' + bearer)
          .send(body)
          .expect(401);
        await request(server).post(route).set('Cookie', cookie).send(body).expect(403);
        const foreign = await request(server)
          .post(route)
          .set('Origin', 'https://foreign.example.test')
          .set('Cookie', cookie)
          .send(body);
        expect([401, 403]).toContain(foreign.status);
        await request(server)
          .post(prefix + '/exercises')
          .set('Cookie', cookie)
          .send(body)
          .expect(401);
        await auth(request(server).patch(route + '/' + privateExerciseId))
          .send({ name: 'Forbidden' })
          .expect(404);
        await auth(request(server).delete(route + '/' + privateExerciseId)).expect(404);
        await auth(request(server).post(route))
          .send({ ...body, creationScope: 'ATHLETE' })
          .expect(400);
      }
      const verifyAllowed = async (state: string) => {
        for (const prefix of ['', '/v1']) {
          const route = prefix + '/admin/exercises';
          const created = await auth(request(server).post(route))
            .send({ ...body, name: 'BR51 ' + state + ' ' + randomUUID() })
            .expect('Cache-Control', 'no-store')
            .expect(201);
          expect(created.body.source).toBe('GLOBAL');
          const id = created.body.id as string;
          exerciseIds.push(id);
          await auth(request(server).patch(route + '/' + id))
            .send({ name: 'BR51 updated' })
            .expect(200);
          await auth(request(server).delete(route + '/' + id)).expect(200);
        }
      };
      await verifyAllowed('missing');
      await prisma.adminMembership.create({
        data: { userId: admin.id, origin: 'LEGACY_ADMIN_INVENTORY' },
      });
      await verifyAllowed('pending');
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: {
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: ownerId,
        },
      });
      await verifyAllowed('super admin');
      for (const role of ['ADMIN', 'MODERATOR'] as const) {
        await prisma.adminMembership.update({ where: { userId: admin.id }, data: { role } });
        const status = role === 'ADMIN' ? 403 : 401;
        await auth(request(server).post('/v1/admin/exercises')).send(body).expect(status);
        await auth(request(server).patch('/v1/admin/exercises/' + globalExerciseId))
          .send({ name: 'Forbidden' })
          .expect(status);
        await auth(request(server).delete('/v1/admin/exercises/' + globalExerciseId)).expect(
          status,
        );
      }
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: {
          role: 'SUPER_ADMIN',
          status: 'REVOKED',
          revokedAt: new Date(),
          revokedById: ownerId,
        },
      });
      await auth(request(server).post('/v1/admin/exercises')).send(body).expect(401);
      await prisma.adminMembership.update({
        where: { userId: admin.id },
        data: { status: 'ACTIVE', revokedAt: null, revokedById: null },
      });
      // Admit a real HTTP request, then revoke only its exact session before
      // the final transactional check. No mocked authorization result.
      let entered!: () => void;
      let release!: () => void;
      const arrived = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = authority.assertForWrite.bind(authority);
      const spy = vi.spyOn(authority, 'assertForWrite').mockImplementation(async (tx, id, sid) => {
        expect(id).toBe(admin.id);
        expect(sid).toBe(sessionId);
        entered();
        await resume;
        return original(tx, id, sid);
      });
      let action: Promise<request.Response> | undefined;
      try {
        action = auth(request(server).delete('/v1/admin/exercises/' + globalExerciseId)).then(
          (result) => result,
        );
        await Promise.race([
          arrived,
          action.then(() => {
            throw new Error('Write did not reach exact session check');
          }),
        ]);
        await prisma.session.delete({ where: { id: sessionId } });
        release();
        expect((await action).status).toBe(403);
      } finally {
        release();
        await action;
        spy.mockRestore();
      }
      expect(await prisma.exercise.findUniqueOrThrow({ where: { id: globalExerciseId } })).toEqual(
        before,
      );
      const recoveryPending = (await challenge.begin(admin.id, password))!;
      const recovery = (await challenge.complete(recoveryPending.token, {
        recoveryCode: confirmed!.recoveryCodes[0]!,
      }))!;
      expect(recovery.session.metadata?.adminMfaMethod).toBe('recovery');
      for (const prefix of ['', '/v1']) {
        await request(server)
          .post(prefix + '/admin/exercises')
          .set('Origin', origin)
          .set('Cookie', cookieFor(recovery.token))
          .send(body)
          .expect(401);
      }
      expect(
        await prisma.exercise.count({ where: { createdById: admin.id, source: 'GLOBAL' } }),
      ).toBe(6);
    } finally {
      await prisma.adminMembership.deleteMany({ where: { userId: admin.id } });
      config.set('MFA_ENCRYPTION_KEYS', previous);
    }
  }, 30_000);

  describe('POST /exercises', () => {
    it('should reject attempts to override protected fields', async () => {
      const response = await request(app!.getHttpServer())
        .post('/v1/exercises')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Malicious Exercise',
          source: 'GLOBAL',
          createdById: 'another-user',
          isArchived: false,
          muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
          equipment: [],
        });

      expect(response.status).toBe(400);
    });

    it('uses live TrainerProfile approval for legacy trainer exercise creation', async () => {
      const email = `exercise-trainer-create-${randomUUID()}@example.com`;
      const trainerUser = await prisma.user.create({
        data: {
          email,
          passwordHash: await passwordHasher.hash(password),
          role: 'TRAINER',
        },
        select: { id: true },
      });
      userIds.push(trainerUser.id);

      try {
        await prisma.trainerProfile.create({
          data: {
            userId: trainerUser.id,
            isActive: true,
            approvedAt: new Date(),
            approvedById: ownerId,
          },
        });
        const cookie = await login(email);
        const payload = {
          muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
          equipment: [],
        };
        const approved = await request(app!.getHttpServer())
          .post('/exercises')
          .set('Cookie', cookie)
          .send({ ...payload, name: 'Approved Trainer Exercise' });
        expect(approved.status).toBe(201);
        expect(approved.body).toMatchObject({
          source: 'TRAINER_CUSTOM',
          createdById: trainerUser.id,
        });
        exerciseIds.push(approved.body.id as string);

        await prisma.trainerProfile.update({
          where: { userId: trainerUser.id },
          data: { isActive: false, revokedAt: new Date(), revokedById: ownerId },
        });

        // The same session role is now stale. It cannot mint a Trainer exercise.
        const revoked = await request(app!.getHttpServer())
          .post('/exercises')
          .set('Cookie', cookie)
          .send({ ...payload, name: 'Revoked Trainer Personal Exercise' });
        expect(revoked.status).toBe(201);
        expect(revoked.body).toMatchObject({
          source: 'ATHLETE_CUSTOM',
          visibility: 'PRIVATE',
          createdById: trainerUser.id,
        });
        exerciseIds.push(revoked.body.id as string);
      } finally {
        await prisma.trainerProfile.deleteMany({ where: { userId: trainerUser.id } });
      }
    });

    it('honors explicit dual-capability creation scope and denies revoked Trainer intent', async () => {
      const server = app!.getHttpServer();
      const payload = {
        muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
        equipment: [],
      };

      await prisma.trainerProfile.create({
        data: {
          userId: ownerId,
          isActive: true,
          approvedAt: new Date(),
          approvedById: ownerId,
        },
      });

      try {
        const trainerExercise = await request(server)
          .post('/exercises')
          .set('Cookie', ownerCookie)
          .send({ ...payload, name: 'Dual Capability Trainer Exercise', creationScope: 'TRAINER' });
        expect(trainerExercise.status).toBe(201);
        expect(trainerExercise.body).toMatchObject({
          source: 'TRAINER_CUSTOM',
          visibility: null,
          createdById: ownerId,
        });
        exerciseIds.push(trainerExercise.body.id as string);
        const ownTrainerRead = await request(server)
          .get(`/exercises/${trainerExercise.body.id as string}`)
          .set('Cookie', ownerCookie);
        expect(ownTrainerRead.status).toBe(200);

        const ownExercise = await request(server)
          .post('/exercises')
          .set('Cookie', ownerCookie)
          .send({
            ...payload,
            name: 'Dual Capability Personal Exercise',
            creationScope: 'ATHLETE',
          });
        expect(ownExercise.status).toBe(201);
        expect(ownExercise.body).toMatchObject({
          source: 'ATHLETE_CUSTOM',
          visibility: 'PRIVATE',
          createdById: ownerId,
        });
        exerciseIds.push(ownExercise.body.id as string);

        const invalid = await request(server)
          .post('/exercises')
          .set('Cookie', ownerCookie)
          .send({ ...payload, name: 'Invalid Scope', creationScope: 'GLOBAL' });
        expect(invalid.status).toBe(400);

        await prisma.trainerProfile.update({
          where: { userId: ownerId },
          data: { isActive: false, revokedAt: new Date(), revokedById: ownerId },
        });

        // Revocation removes Trainer actions, not ownership of existing records.
        const retained = await request(server)
          .get(`/exercises/${trainerExercise.body.id as string}`)
          .set('Cookie', ownerCookie);
        expect(retained.status).toBe(200);

        const revoked = await request(server)
          .post('/exercises')
          .set('Cookie', ownerCookie)
          .send({ ...payload, name: 'Revoked Trainer Scope', creationScope: 'TRAINER' });
        expect(revoked.status).toBe(403);
        expect(
          await prisma.exercise.count({
            where: { name: 'Revoked Trainer Scope', createdById: ownerId },
          }),
        ).toBe(0);

        const personal = await request(server)
          .post('/exercises')
          .set('Cookie', ownerCookie)
          .send({ ...payload, name: 'Revoked Trainer Personal Scope', creationScope: 'ATHLETE' });
        expect(personal.status).toBe(201);
        expect(personal.body).toMatchObject({
          source: 'ATHLETE_CUSTOM',
          visibility: 'PRIVATE',
          createdById: ownerId,
        });
        exerciseIds.push(personal.body.id as string);
      } finally {
        await prisma.trainerProfile.deleteMany({ where: { userId: ownerId } });
      }
    });

    it('should create a private athlete exercise', async () => {
      const http = request(app!.getHttpServer());
      const issued = await http
        .post('/auth/token')
        .send({ email: ownerEmail, password })
        .expect(200);
      const response = await http
        .post('/v1/exercises')
        .set('Authorization', 'Bearer ' + String(issued.body.accessToken))
        .send({
          name: 'My Custom Bench Press',
          description: 'My personal variation',
          exerciseType: 'STRENGTH',
          visibility: 'PRIVATE',
          muscleGroups: [
            { slug: 'chest', role: 'PRIMARY' },
            { slug: 'triceps', role: 'SECONDARY' },
          ],
          equipment: ['barbell'],
        });

      expect(response.status).toBe(201);

      expect(response.body).toMatchObject({
        name: 'My Custom Bench Press',
        source: 'ATHLETE_CUSTOM',
        visibility: 'PRIVATE',
        createdById: ownerId,
        isArchived: false,
      });

      createdExerciseId = response.body.id;
      exerciseIds.push(createdExerciseId);
    });
  });

  describe('PATCH /exercises/:id', () => {
    it('should allow the owner to update their exercise', async () => {
      const response = await request(app!.getHttpServer())
        .patch(`/v1/exercises/${createdExerciseId}`)
        .set('Cookie', ownerCookie)
        .send({
          name: 'Updated Custom Bench Press',
        });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe('Updated Custom Bench Press');
    });

    it('should reject updates by another athlete', async () => {
      const response = await request(app!.getHttpServer())
        .patch(`/exercises/${createdExerciseId}`)
        .set('Cookie', otherAthleteCookie)
        .send({
          name: 'Unauthorized Update',
        });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Exercise not found',
      });
    });
  });

  describe('DELETE /exercises/:id', () => {
    it('should archive an exercise owned by the athlete', async () => {
      const response = await request(app!.getHttpServer())
        .delete(`/v1/exercises/${createdExerciseId}`)
        .set('Cookie', ownerCookie);

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: createdExerciseId,
        isArchived: true,
      });
      const archived = await prisma.exercise.findUniqueOrThrow({
        where: { id: createdExerciseId },
      });
      expect(archived.isArchived).toBe(true);
    });

    it('should not return archived exercises', async () => {
      const http = request(app!.getHttpServer());
      for (const prefix of ['', '/v1']) {
        await http
          .get(`${prefix}/exercises/${createdExerciseId}`)
          .set('Cookie', ownerCookie)
          .expect(404);
      }
    });
  });

  describe('Workout start after exercise archive', () => {
    it('returns the existing 409 contract and preserves a planned workout snapshot', async () => {
      const source = await request(app!.getHttpServer())
        .post('/exercises')
        .set('Cookie', ownerCookie)
        .send({
          name: `Archive start regression ${randomUUID()}`,
          exerciseType: 'STRENGTH',
          visibility: 'PRIVATE',
          muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
          equipment: [],
        });
      expect(source.status).toBe(201);
      const sourceId = source.body.id as string;
      exerciseIds.push(sourceId);

      const created = await request(app!.getHttpServer())
        .post('/workouts')
        .set('Cookie', ownerCookie)
        .send({
          title: 'Planned workout with soon-archived exercise',
          exercises: [
            {
              exerciseId: sourceId,
              sets: [{ plannedReps: 8 }],
            },
          ],
        });
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('PLANNED');
      const workoutId = created.body.id as string;
      expect(created.body.exercises[0].exerciseId).toBe(sourceId);

      const archived = await request(app!.getHttpServer())
        .delete(`/exercises/${sourceId}`)
        .set('Cookie', ownerCookie);
      expect(archived.status).toBe(200);
      expect(archived.body.isArchived).toBe(true);

      // PR #67: archival must also prevent creating a NEW workout using the
      // archived source, while an earlier planned workout stays in history.
      const blockedCreate = await request(app!.getHttpServer())
        .post('/workouts')
        .set('Cookie', ownerCookie)
        .send({
          title: 'Cannot create another workout using archived exercise',
          exercises: [
            {
              exerciseId: sourceId,
              sets: [{ plannedReps: 8 }],
            },
          ],
        });
      expect(blockedCreate.status).toBe(400);
      expect(blockedCreate.body).toMatchObject({
        statusCode: 400,
        code: 'BAD_REQUEST',
        message: 'One or more exercises are not available',
      });
      expect(blockedCreate.headers['cache-control']).toBe('no-store');
      expect(
        await prisma.workout.count({
          where: {
            athleteId: ownerId,
            title: 'Cannot create another workout using archived exercise',
          },
        }),
      ).toBe(0);

      const start = await request(app!.getHttpServer())
        .post(`/workouts/${workoutId}/start`)
        .set('Cookie', ownerCookie);
      expect(start.status).toBe(409);
      expect(start.body.code).toBe('CONFLICT');
      expect(start.headers['cache-control']).toBe('no-store');

      const history = await request(app!.getHttpServer())
        .get(`/workouts/${workoutId}`)
        .set('Cookie', ownerCookie);
      expect(history.status).toBe(200);
      expect(history.body).toMatchObject({
        status: 'PLANNED',
        startedAt: null,
        exercises: [
          {
            exerciseId: sourceId,
            exerciseNameSnapshot: source.body.name,
          },
        ],
      });
    });
  });
});
