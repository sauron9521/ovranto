import { createHash, randomUUID } from 'node:crypto';

import { Authenticate, PasswordHasher, SessionService, TokenService } from '@nestjs/authentication';
import { AuthorizationGuard, AuthorizationService, Can, Policy } from '@nestjs/authorization';
import {
  Controller,
  Get,
  Inject,
  StandardSchemaValidationPipe,
  UseGuards,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { enableUriVersioning } from '#common/http/uri-versioning';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { AdminSessionAuthorizationPolicy } from '#interfaces/admin/authentication/policies/admin-session-authorization.policy';
import { AdminDashboardAuthorizationPolicy } from '#interfaces/admin/dashboard/policies/admin-dashboard-authorization.policy';
import { AdminInboxAuthorizationPolicy } from '#interfaces/admin/notifications/policies/admin-inbox-authorization.policy';
import { TrainerReviewAuthorizationPolicy } from '#interfaces/admin/trainer-onboarding/policies/trainer-review-authorization.policy';
import { WorkoutCreationAuthorizationPolicy } from '#interfaces/athlete/workouts/policies/workout-creation-authorization.policy';
import { WorkoutEditAuthorizationPolicy } from '#interfaces/athlete/workouts/policies/workout-edit-authorization.policy';
import { WorkoutLifecycleAuthorizationPolicy } from '#interfaces/athlete/workouts/policies/workout-lifecycle-authorization.policy';
import { WorkoutReadAuthorizationPolicy } from '#interfaces/athlete/workouts/policies/workout-read-authorization.policy';
import { AccountOwnerAuthorizationPolicy } from '#interfaces/shared/accounts/policies/account-owner-authorization.policy';
import { ExerciseActorAuthorizationPolicy } from '#interfaces/shared/exercises/policies/exercise-actor-authorization.policy';
import { NotificationOwnerAuthorizationPolicy } from '#interfaces/shared/notifications/policies/notification-owner-authorization.policy';
import { TrainerProgramAuthorizationPolicy } from '#interfaces/trainer/training-programs/policies/trainer-program-authorization.policy';
import { TrainerDashboardAuthorizationPolicy } from '#interfaces/trainer/trainer-athlete-relationships/policies/trainer-dashboard-authorization.policy';
import { ADMIN_MEMBERSHIP_READER, type AdminMembershipReader } from '#core/accounts/public-api';
import { AdminMfaEnrollmentService } from '../../../src/core/authentication/services/admin-mfa-enrollment.service.js';
import { AdminMfaChallengeService } from '../../../src/core/authentication/services/admin-mfa-challenge.service.js';
import { PersistedAdminMfaChallengeService } from '../../../src/core/authentication/services/persisted-admin-mfa-challenge.service.js';
import { AuthAccountThrottleService } from '../../../src/core/authentication/services/auth-account-throttle.service.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { codeAt, confirmPreviousTotpStep } from '../../utility/totp-code.js';
import { compareAuthorizationResponses } from './authorization-http-parity.js';

@Policy()
class RealmFixturePolicy {
  ordinary(principal: HttpAuthorizationPrincipal | null) {
    return principal?.realm === 'ordinary';
  }

  console(principal: HttpAuthorizationPrincipal | null) {
    return (
      principal?.realm === 'admin' &&
      hasAdminPermission(principal.role, 'admin.console.read', principal.id)
    );
  }
}

// Test-only routes, never registered in production.
@Controller('authorization-foundation-test/admin')
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard, AuthorizationGuard)
class AdminFixtureController {
  @Get('metrics')
  @Can(AdminDashboardAuthorizationPolicy, 'readMetrics')
  metrics() {
    return { allowed: true };
  }

  @Get()
  @Can(RealmFixturePolicy, 'console')
  read() {
    return { allowed: true };
  }
}

@Controller('authorization-foundation-test/ordinary')
@UseGuards(AuthorizationGuard)
class OrdinaryFixtureController {
  @Get()
  @Can(RealmFixturePolicy, 'ordinary')
  read() {
    return { allowed: true };
  }
}

// Positive control: a real service denial must reach the vendor mapper.
// No privileged action is performed by this test-only route.
@Controller('authorization-foundation-test/denial')
class DenialFixtureController {
  constructor(@Inject(AuthorizationService) private readonly authorization: AuthorizationService) {}

  @Get()
  @Authenticate({ optional: true })
  @Can.Anyone()
  async deny(@CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null) {
    await this.authorization.authorize(RealmFixturePolicy, 'console', principal);
  }
}

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('AUTHZ03/09 foundation parity (actual AppModule + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId = '';
  let adminId = '';
  let cookie = '';
  let bearer = '';
  const suffix = randomUUID();
  const gate = new AuthorizationDeclarationGuard();
  const gateChecks = vi.spyOn(gate, 'canActivate');

  beforeAll(async () => {
    useTestDatabase();
    const database = new URL(process.env.TEST_DATABASE_URL!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)) {
      throw new Error('AUTHZ03 requires loopback disposable PostgreSQL');
    }
    const { AppModule } = await import('../../../src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule, ApiAuthorizationModule],
      controllers: [OrdinaryFixtureController, AdminFixtureController, DenialFixtureController],
      providers: [RealmFixturePolicy, AdminDashboardAuthorizationPolicy],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication({ logger: false });
    // Test-only registration; production AppModule and vendor options stay unchanged.
    if (candidate) app.useGlobalGuards(gate);
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const ordinary = await prisma.user.create({
      data: {
        email: 'authz-foundation-' + suffix + '@example.test',
        passwordHash: 'fixture-only',
        role: 'ATHLETE',
      },
      select: { id: true },
    });
    userId = ordinary.id;
    cookie = (await app.get(SessionService).create(userId)).cookie.split(';')[0]!;
    bearer = 'Bearer ' + (await app.get(TokenService).issue(userId)).accessToken;
  }, 30_000);

  afterAll(async () => {
    try {
      for (const id of [userId, adminId]) {
        if (!id || !prisma) continue;
        await app.get(TokenService).revokeAll(id);
        await app.get(SessionService).revokeAll(id);
        await prisma.user.deleteMany({ where: { id } });
      }
    } finally {
      await app?.close();
    }
  }, 30_000);

  it('preserves real public, optional and account-read behavior, validation order and single policy execution', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    await compare(
      () => http.get('/health/live'),
      200,
      'handler',
      (response) => {
        expect(response.body).toEqual({ status: 'ok' });
      },
    );
    const ownerPolicy = vi.spyOn(
      app.get(AccountOwnerAuthorizationPolicy),
      'requireAccessOwnResource',
    );
    try {
      for (const prefix of ['', '/v1']) {
        await compare(() => http.get(prefix + '/exercises/muscle-groups'), 200, 'handler');
        await http
          .get(prefix + '/exercises/muscle-groups')
          .set('Cookie', cookie)
          .expect(200);
        await http
          .get(prefix + '/users/me')
          .expect('Cache-Control', 'no-store')
          .expect(401);
        for (const [header, value] of [
          ['Cookie', cookie],
          ['Authorization', bearer],
        ] as const) {
          gateChecks.mockClear();
          ownerPolicy.mockClear();
          const profile = await http
            .get(prefix + '/users/me')
            .set(header, value)
            .expect('Cache-Control', 'no-store')
            .expect(200);
          expect(profile.body.id).toBe(userId);
          expect(ownerPolicy).toHaveBeenCalledTimes(1);
          expect(gateChecks).toHaveBeenCalledTimes(candidate ? 1 : 0);
        }
        const invalid = await http
          .get(prefix + '/workout-analytics/exercises/not-a-uuid')
          .set('Cookie', cookie)
          .expect('Cache-Control', 'no-store')
          .expect(400);
        expect(invalid.body).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
        expect(invalid.headers['x-request-id']).toBe(invalid.body.requestId);
        const settingsConflict = await http
          .get(prefix + '/users/me/notification-settings')
          .set('Cookie', cookie)
          .set('x-notification-owner', randomUUID())
          .expect('Cache-Control', 'no-store')
          .expect(409);
        expect(settingsConflict.body).toMatchObject({
          statusCode: 409,
          code: 'CONFLICT',
          message: 'Notification account changed',
        });
        expect(settingsConflict.headers['x-request-id']).toBe(settingsConflict.body.requestId);
      }
    } finally {
      ownerPolicy.mockRestore();
    }
  }, 30_000);

  it('preserves strict, actor and owner policy execution across the interceptor boundary', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const otherId = randomUUID();
    const workoutId = randomUUID();
    const absent = randomUUID();
    const owner = vi.spyOn(app.get(AccountOwnerAuthorizationPolicy), 'requireAccessOwnResource');
    const strict = vi.spyOn(app.get(WorkoutReadAuthorizationPolicy), 'requireReadPersonalWorkouts');
    const actor = vi.spyOn(app.get(ExerciseActorAuthorizationPolicy), 'requireAccessAsActor');
    try {
      await prisma.user.create({
        data: {
          id: otherId,
          email: 'authz-other-' + suffix + '@example.test',
          passwordHash: 'fixture-only',
          role: 'ATHLETE',
        },
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      await prisma.workout.create({
        data: {
          id: workoutId,
          title: 'Own result',
          athleteId: userId,
          createdById: userId,
          status: 'COMPLETED',
          completedAt: new Date(),
          notes: 'private fixture note',
        },
      });
      for (const prefix of ['', '/v1']) {
        await compare(
          () => http.get(prefix + '/users/me').set('Cookie', cookie),
          200,
          'handler',
          (response) => {
            expect(response.body.id).toBe(userId);
            expect(owner).toHaveBeenCalledExactlyOnceWith({ id: userId });
            owner.mockClear();
          },
        );
        const result = (id: string) => http.get(prefix + '/workouts/' + id + '/export?locale=en');
        await compare(() => result(workoutId), 401, 'guard');
        await compare(() => result('invalid').set('Cookie', cookie), 400, 'handler');
        expect(strict).not.toHaveBeenCalled();
        await compare(
          () => result(workoutId).set('Authorization', bearer),
          200,
          'handler',
          (response) => {
            expect(response.body.workout.title).toBe('Own result');
            expect(response.text).not.toContain('private fixture note');
            expect(strict).toHaveBeenCalledExactlyOnceWith({
              realm: 'ordinary',
              id: userId,
              role: 'ATHLETE',
            });
            strict.mockClear();
          },
        );
        await compare(
          () => result(workoutId).set('Authorization', other),
          404,
          'handler',
          (response) => {
            expect(response.body.message).toBe('Completed workout not found');
            expect(strict).toHaveBeenCalledExactlyOnceWith({
              realm: 'ordinary',
              id: otherId,
              role: 'ATHLETE',
            });
            strict.mockClear();
          },
        );
        const archive = (id: string) =>
          http.delete(prefix + '/exercises/' + id).set('Cookie', cookie);
        await compare(() => archive('invalid'), 400, 'handler');
        expect(actor).not.toHaveBeenCalled();
        await compare(
          () => archive(absent),
          404,
          'handler',
          () => {
            expect(actor).toHaveBeenCalledExactlyOnceWith({ id: userId, role: 'ATHLETE' });
            actor.mockClear();
          },
        );
      }
    } finally {
      owner.mockRestore();
      strict.mockRestore();
      actor.mockRestore();
      await prisma.workout.deleteMany({ where: { id: workoutId } });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: otherId } });
    }
  }, 30_000);

  it('preserves workout mutation ownership, policy execution and idempotent creation', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const otherId = randomUUID();
    const exerciseId = randomUUID();
    const createPolicy = vi.spyOn(
      app.get(WorkoutCreationAuthorizationPolicy),
      'requireCreatePersonalWorkout',
    );
    const editPolicy = vi.spyOn(
      app.get(WorkoutEditAuthorizationPolicy),
      'requireEditPersonalWorkout',
    );
    const principal = { realm: 'ordinary', id: userId, role: 'ATHLETE' };
    try {
      await prisma.user.create({
        data: {
          id: otherId,
          email: 'authz-write-other-' + suffix + '@example.test',
          passwordHash: 'fixture-only',
          role: 'ATHLETE',
        },
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      await prisma.exercise.create({
        data: { id: exerciseId, name: 'AUTHZ write fixture ' + suffix, source: 'GLOBAL' },
      });
      for (const prefix of ['', '/v1']) {
        const key = randomUUID();
        const body = {
          title: 'Authorization write fixture',
          exercises: [{ exerciseId, sets: [{ plannedReps: 8 }] }],
        };
        const where = { athleteId: userId, idempotencyKey: key };
        const create = () => http.post(prefix + '/workouts').set('Idempotency-Key', key);
        await compare(() => create().send(body), 401, 'guard');
        await compare(
          () =>
            create()
              .set('Cookie', cookie)
              .send({ ...body, exercises: [] }),
          400,
          'handler',
        );
        expect(createPolicy).not.toHaveBeenCalled();
        expect(await prisma.workout.count({ where })).toBe(0);

        const created = await create().set('Cookie', cookie).send(body).expect(201);
        expect(createPolicy).toHaveBeenCalledExactlyOnceWith(principal);
        createPolicy.mockClear();
        const workoutId = created.body.id as string;
        const persisted = await prisma.workout.findUniqueOrThrow({
          where: { id: workoutId },
          include: { exercises: { include: { sets: true } } },
        });
        expect(persisted).toMatchObject({
          athleteId: userId,
          createdById: userId,
          title: body.title,
          status: 'PLANNED',
          idempotencyKey: key,
        });
        expect(persisted.exercises).toHaveLength(1);
        expect(persisted.exercises[0].sets).toHaveLength(1);
        expect(persisted.exercises[0].sets[0].plannedReps).toBe(8);

        // Intentional idempotency retry, not a generic interceptor replay of a write.
        const replay = await create().set('Authorization', bearer).send(body).expect(201);
        expect(replay.body.id).toBe(workoutId);
        expect(createPolicy).toHaveBeenCalledExactlyOnceWith(principal);
        createPolicy.mockClear();
        expect(await prisma.workout.count({ where })).toBe(1);

        await compare(
          () =>
            create()
              .set('Authorization', bearer)
              .send({ ...body, title: 'Different request' }),
          409,
          'handler',
          () => {
            expect(createPolicy).toHaveBeenCalledExactlyOnceWith(principal);
            createPolicy.mockClear();
          },
        );
        expect(await prisma.workout.count({ where })).toBe(1);
        expect(await prisma.workout.findUniqueOrThrow({ where: { id: workoutId } })).toMatchObject({
          title: body.title,
          athleteId: userId,
        });

        const patch = (id: string) => http.patch(prefix + '/workouts/' + id);
        const changed = { title: 'Updated by owner' };
        await compare(() => patch(workoutId).send(changed), 401, 'guard');
        await compare(() => patch(workoutId).set('Cookie', cookie).send({}), 400, 'handler');
        expect(editPolicy).not.toHaveBeenCalled();
        await compare(
          () => patch(workoutId).set('Authorization', other).send(changed),
          404,
          'handler',
          (response) => {
            expect(response.body.message).toBe('Workout not found');
            expect(editPolicy).toHaveBeenCalledExactlyOnceWith({
              realm: 'ordinary',
              id: otherId,
              role: 'ATHLETE',
            });
            editPolicy.mockClear();
          },
        );
        expect(await prisma.workout.findUniqueOrThrow({ where: { id: workoutId } })).toMatchObject({
          title: body.title,
          athleteId: userId,
        });

        const updated = await patch(workoutId)
          .set('Authorization', bearer)
          .send(changed)
          .expect(200);
        expect(updated.body).toMatchObject({ id: workoutId, title: changed.title });
        expect(editPolicy).toHaveBeenCalledExactlyOnceWith(principal);
        editPolicy.mockClear();
        expect(await prisma.workout.findUniqueOrThrow({ where: { id: workoutId } })).toMatchObject({
          title: changed.title,
          athleteId: userId,
          createdById: userId,
        });
      }
    } finally {
      createPolicy.mockRestore();
      editPolicy.mockRestore();
      await prisma.workout.deleteMany({
        where: { athleteId: userId, exercises: { some: { exerciseId } } },
      });
      await prisma.exercise.deleteMany({ where: { id: exerciseId } });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: otherId } });
    }
  }, 30_000);

  it('preserves lifecycle transitions and revision-fenced set writes with owner isolation', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const otherId = randomUUID();
    const exerciseId = randomUUID();
    const workoutIds: string[] = [];
    const lifecycle = vi.spyOn(
      app.get(WorkoutLifecycleAuthorizationPolicy),
      'requireTransitionPersonalWorkout',
    );
    const edit = vi.spyOn(app.get(WorkoutEditAuthorizationPolicy), 'requireEditPersonalWorkout');
    const principal = { realm: 'ordinary', id: userId, role: 'ATHLETE' };
    const foreign = { realm: 'ordinary', id: otherId, role: 'ATHLETE' };
    const assertLifecycle = (actor: typeof principal) => {
      expect(lifecycle).toHaveBeenCalledExactlyOnceWith(actor);
      lifecycle.mockClear();
    };
    const assertEdit = (actor: typeof principal) => {
      expect(edit).toHaveBeenCalledExactlyOnceWith(actor);
      edit.mockClear();
    };
    try {
      await prisma.user.create({
        data: {
          id: otherId,
          email: 'authz-lifecycle-other-' + suffix + '@example.test',
          passwordHash: 'fixture-only',
          role: 'ATHLETE',
        },
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      await prisma.exercise.create({
        data: { id: exerciseId, name: 'AUTHZ lifecycle fixture ' + suffix, source: 'GLOBAL' },
      });
      for (const prefix of ['', '/v1']) {
        const planned = await prisma.workout.create({
          data: {
            title: 'Lifecycle fixture',
            athleteId: userId,
            createdById: userId,
            exercises: {
              create: {
                exerciseId,
                exerciseNameSnapshot: 'Lifecycle exercise',
                exerciseTypeSnapshot: 'STRENGTH',
                sets: { create: { setNumber: 1, plannedReps: 8 } },
              },
            },
          },
          include: { exercises: { include: { sets: true } } },
        });
        workoutIds.push(planned.id);
        const cancelled = await prisma.workout.create({
          data: { title: 'Cancellation fixture', athleteId: userId, createdById: userId },
        });
        workoutIds.push(cancelled.id);
        const setId = planned.exercises[0].sets[0].id;
        const path = prefix + '/workouts/' + planned.id;
        const cancelPath = prefix + '/workouts/' + cancelled.id + '/cancel';
        const transition = (action: string) => http.post(path + '/' + action);
        const setPath = path + '/sets/' + setId;
        const result = { status: 'COMPLETED', actualReps: 8, expectedRevision: 0 };
        const readWorkout = () => prisma.workout.findUniqueOrThrow({ where: { id: planned.id } });
        const readSet = () => prisma.workoutSet.findUniqueOrThrow({ where: { id: setId } });

        await compare(() => transition('start'), 401, 'guard');
        await compare(
          () => http.post(prefix + '/workouts/invalid/start').set('Cookie', cookie),
          400,
          'handler',
        );
        expect(lifecycle).not.toHaveBeenCalled();
        await compare(
          () => transition('start').set('Authorization', other),
          404,
          'handler',
          () => assertLifecycle(foreign),
        );
        expect(await readWorkout()).toMatchObject({ status: 'PLANNED', startedAt: null });

        await transition('start').set('Cookie', cookie).expect(200);
        assertLifecycle(principal);
        expect(await readWorkout()).toMatchObject({
          athleteId: userId,
          status: 'IN_PROGRESS',
          startedAt: expect.any(Date),
          completedAt: null,
        });

        await compare(
          () => transition('start').set('Cookie', cookie),
          400,
          'handler',
          () => assertLifecycle(principal),
        );
        await compare(
          () => transition('complete').set('Cookie', cookie),
          400,
          'handler',
          () => assertLifecycle(principal),
        );
        expect(await readWorkout()).toMatchObject({ status: 'IN_PROGRESS', completedAt: null });

        await compare(() => http.patch(setPath).send(result), 401, 'guard');
        await compare(
          () =>
            http
              .patch(setPath)
              .set('Cookie', cookie)
              .send({ ...result, expectedRevision: -1 }),
          400,
          'handler',
        );
        expect(edit).not.toHaveBeenCalled();
        await compare(
          () => http.patch(setPath).set('Authorization', other).send(result),
          404,
          'handler',
          () => assertEdit(foreign),
        );
        const untouched = await readSet();
        expect(untouched).toMatchObject({ status: 'PENDING', revision: 0, actualReps: null });

        const updated = await http
          .patch(setPath)
          .set('Authorization', bearer)
          .send(result)
          .expect(200);
        assertEdit(principal);
        expect(updated.body).toMatchObject({ id: setId, revision: 1, actualReps: 8 });
        const saved = await readSet();
        expect(saved).toMatchObject({ status: 'COMPLETED', revision: 1, actualReps: 8 });
        await compare(
          () =>
            http
              .patch(setPath)
              .set('Cookie', cookie)
              .send({ ...result, actualReps: 12 }),
          409,
          'handler',
          () => assertEdit(principal),
        );
        expect(await readSet()).toEqual(saved);

        await compare(
          () => transition('complete').set('Authorization', other),
          404,
          'handler',
          () => assertLifecycle(foreign),
        );
        expect(await readWorkout()).toMatchObject({ status: 'IN_PROGRESS', completedAt: null });
        await transition('complete').set('Authorization', bearer).expect(200);
        assertLifecycle(principal);
        const completed = await readWorkout();
        expect(completed).toMatchObject({
          athleteId: userId,
          status: 'COMPLETED',
          completedAt: expect.any(Date),
        });

        await compare(
          () => transition('complete').set('Cookie', cookie),
          400,
          'handler',
          () => assertLifecycle(principal),
        );
        await compare(
          () => transition('cancel').set('Cookie', cookie),
          400,
          'handler',
          () => assertLifecycle(principal),
        );
        expect(await readWorkout()).toEqual(completed);

        await compare(
          () => http.post(cancelPath).set('Authorization', other),
          404,
          'handler',
          () => assertLifecycle(foreign),
        );
        expect(await prisma.workout.findUniqueOrThrow({ where: { id: cancelled.id } })).toEqual(
          cancelled,
        );
        await http.post(cancelPath).set('Cookie', cookie).expect(200);
        assertLifecycle(principal);
        expect(
          await prisma.workout.findUniqueOrThrow({ where: { id: cancelled.id } }),
        ).toMatchObject({
          athleteId: userId,
          status: 'CANCELLED',
        });
      }
    } finally {
      lifecycle.mockRestore();
      edit.mockRestore();
      await prisma.workout.deleteMany({ where: { id: { in: workoutIds } } });
      await prisma.exercise.deleteMany({ where: { id: exerciseId } });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: otherId } });
    }
  }, 30_000);

  it('rechecks persisted Trainer capability with credentials issued before approval and revocation', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const dashboard = vi.spyOn(
      app.get(TrainerDashboardAuthorizationPolicy),
      'requireReadDashboard',
    );
    const reviewerId = randomUUID();
    const missingRelation = randomUUID();
    const checkPolicy = () => {
      expect(dashboard).toHaveBeenCalledExactlyOnceWith({
        realm: 'ordinary',
        id: userId,
        role: 'ATHLETE',
      });
      dashboard.mockClear();
    };
    try {
      await prisma.user.create({
        data: {
          id: reviewerId,
          email: 'authz-reviewer-' + suffix + '@example.test',
          role: 'ADMIN',
          passwordHash: 'fixture-only',
        },
      });
      await prisma.trainerProfile.create({
        data: { userId, isActive: true, approvedAt: new Date(), approvedById: reviewerId },
      });
      for (const prefix of ['', '/v1']) {
        const overview = await http
          .get(prefix + '/trainer-dashboard/overview')
          .set('Cookie', cookie)
          .expect(200);
        expect(overview.body.activeClients).toBe(0);
        checkPolicy();
        await compare(
          () =>
            http
              .get(prefix + '/trainer-dashboard/clients/' + missingRelation + '/progress')
              .set('Authorization', bearer),
          404,
          'handler',
          checkPolicy,
        );
      }
      await prisma.trainerProfile.update({
        where: { userId },
        data: { isActive: false, revokedAt: new Date(), revokedById: reviewerId },
      });
      for (const prefix of ['', '/v1']) {
        for (const [header, value] of [
          ['Cookie', cookie],
          ['Authorization', bearer],
        ] as const) {
          await compare(
            () => http.get(prefix + '/trainer-dashboard/overview').set(header, value),
            403,
            'handler',
            (response) => {
              expect(response.body.message).toBe('Current trainer approval is required');
              checkPolicy();
            },
          );
        }
      }
    } finally {
      dashboard.mockRestore();
      await prisma.trainerProfile.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: reviewerId } });
    }
  }, 30_000);

  it('preserves Trainer program mutations across approval, ownership and revocation', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const reviewerId = randomUUID();
    const otherId = randomUUID();
    const policy = vi.spyOn(app.get(TrainerProgramAuthorizationPolicy), 'requireManagePrograms');
    const principal = { realm: 'ordinary', id: userId, role: 'ATHLETE' };
    const foreign = { realm: 'ordinary', id: otherId, role: 'ATHLETE' };
    const check = (actor: typeof principal) => {
      expect(policy).toHaveBeenCalledExactlyOnceWith(actor);
      policy.mockClear();
    };
    try {
      await prisma.user.createMany({
        data: [
          {
            id: reviewerId,
            email: 'authz-program-review-' + suffix + '@example.test',
            role: 'ADMIN',
            passwordHash: 'fixture-only',
          },
          {
            id: otherId,
            email: 'authz-program-other-' + suffix + '@example.test',
            role: 'ATHLETE',
            passwordHash: 'fixture-only',
          },
        ],
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      const body = { title: 'Authorization program fixture', durationWeeks: 4 };
      const where = { trainerId: userId };
      for (const prefix of ['', '/v1']) {
        const path = prefix + '/training-programs';
        await compare(() => http.post(path).send(body), 401, 'guard');
        await compare(() => http.post(path).set('Cookie', cookie).send({}), 400, 'handler');
        expect(policy).not.toHaveBeenCalled();
        await compare(
          () => http.post(path).set('Authorization', bearer).send(body),
          403,
          'handler',
          () => check(principal),
        );
      }
      expect(await prisma.trainingProgram.count({ where })).toBe(0);
      await prisma.trainerProfile.createMany({
        data: [userId, otherId].map((id) => ({
          userId: id,
          isActive: true,
          approvedAt: new Date(),
          approvedById: reviewerId,
        })),
      });
      for (const prefix of ['', '/v1']) {
        const path = prefix + '/training-programs';
        const created = await http.post(path).set('Cookie', cookie).send(body).expect(201);
        check(principal);
        const id = created.body.id as string;
        const read = () =>
          prisma.trainingProgram.findUniqueOrThrow({
            where: { id },
            include: { versions: true },
          });
        const original = await read();
        expect(original).toMatchObject({ trainerId: userId, status: 'DRAFT' });
        expect(original.versions).toHaveLength(1);
        expect(original.versions[0]).toMatchObject({
          version: 1,
          title: body.title,
          durationWeeks: 4,
          status: 'DRAFT',
        });
        await compare(
          () => http.delete(path + '/' + id).set('Authorization', other),
          404,
          'handler',
          () => check(foreign),
        );
        expect(await read()).toEqual(original);
        await http
          .delete(path + '/' + id)
          .set('Authorization', bearer)
          .expect(200);
        check(principal);
        const archived = await read();
        expect(archived).toMatchObject({ trainerId: userId, status: 'ARCHIVED' });
        expect(archived.versions).toEqual(original.versions);
        await compare(
          () => http.delete(path + '/' + id).set('Cookie', cookie),
          409,
          'handler',
          () => check(principal),
        );
        expect(await read()).toEqual(archived);
      }
      await prisma.trainerProfile.update({
        where: { userId },
        data: { isActive: false, revokedAt: new Date(), revokedById: reviewerId },
      });
      for (const prefix of ['', '/v1']) {
        for (const [header, value] of [
          ['Cookie', cookie],
          ['Authorization', bearer],
        ] as const) {
          await compare(
            () =>
              http
                .post(prefix + '/training-programs')
                .set(header, value)
                .send(body),
            403,
            'handler',
            () => check(principal),
          );
        }
      }
      expect(await prisma.trainingProgram.count({ where })).toBe(2);
    } finally {
      policy.mockRestore();
      await prisma.trainingProgramVersion.deleteMany({ where: { program: { trainerId: userId } } });
      await prisma.trainingProgram.deleteMany({ where: { trainerId: userId } });
      await prisma.trainerProfile.deleteMany({ where: { userId: { in: [userId, otherId] } } });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: { in: [otherId, reviewerId] } } });
    }
  }, 30_000);

  it('preserves notification settings ownership and stale-account write fences', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const otherId = randomUUID();
    const policy = vi.spyOn(
      app.get(NotificationOwnerAuthorizationPolicy),
      'requireAccessOwnNotifications',
    );
    const check = (id: string) => {
      expect(policy).toHaveBeenCalledExactlyOnceWith({ id });
      policy.mockClear();
    };
    try {
      await prisma.user.create({
        data: {
          id: otherId,
          email: 'authz-settings-other-' + suffix + '@example.test',
          role: 'ATHLETE',
          passwordHash: 'fixture-only',
        },
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      const ownerWhere = { userId };
      const otherWhere = { userId: otherId };
      const foreignSettings = await prisma.notificationSettings.create({
        data: { userId: otherId, reminderLeadMinutes: 1440 },
      });
      for (const [prefix, lead] of [
        ['', 15],
        ['/v1', 60],
      ] as const) {
        const path = prefix + '/users/me/notification-settings';
        const body = { reminderLeadMinutes: lead };
        const previous = await prisma.notificationSettings.findUnique({ where: ownerWhere });
        await compare(() => http.patch(path).send(body), 401, 'guard');
        await compare(() => http.patch(path).set('Cookie', cookie).send({}), 400, 'handler');
        await compare(
          () =>
            http
              .patch(path)
              .set('Authorization', other)
              .set('x-notification-owner', userId)
              .send(body),
          409,
          'handler',
        );
        await compare(
          () =>
            http.patch(path).set('Cookie', cookie).set('x-notification-owner', otherId).send(body),
          409,
          'handler',
        );
        expect(policy).not.toHaveBeenCalled();
        expect(await prisma.notificationSettings.findUnique({ where: ownerWhere })).toEqual(
          previous,
        );
        expect(await prisma.notificationSettings.findUniqueOrThrow({ where: otherWhere })).toEqual(
          foreignSettings,
        );
        const [header, value] = prefix ? ['Authorization', bearer] : ['Cookie', cookie];
        const response = await http
          .patch(path)
          .set(header, value)
          .set('x-notification-owner', userId)
          .send(body)
          .expect(200);
        check(userId);
        expect(response.body.reminderLeadMinutes).toBe(lead);
        expect(
          await prisma.notificationSettings.findUniqueOrThrow({ where: ownerWhere }),
        ).toMatchObject(body);
        expect(await prisma.notificationSettings.findUniqueOrThrow({ where: otherWhere })).toEqual(
          foreignSettings,
        );
      }
    } finally {
      policy.mockRestore();
      await prisma.notificationSettings.deleteMany({
        where: { userId: { in: [userId, otherId] } },
      });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: otherId } });
    }
  }, 30_000);

  it('preserves publication and assignment mutations across trainer ownership and state fences', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const reviewerId = randomUUID();
    const otherId = randomUUID();
    const athleteId = randomUUID();
    const exerciseId = randomUUID();
    const policy = vi.spyOn(app.get(TrainerProgramAuthorizationPolicy), 'requireManagePrograms');
    const principal = { realm: 'ordinary', id: userId, role: 'ATHLETE' };
    const foreign = { realm: 'ordinary', id: otherId, role: 'ATHLETE' };
    const check = (actor: typeof principal) => {
      expect(policy).toHaveBeenCalledExactlyOnceWith(actor);
      policy.mockClear();
    };
    try {
      await prisma.user.createMany({
        data: [
          {
            id: reviewerId,
            email: 'authz-publish-review-' + suffix + '@example.test',
            role: 'ADMIN',
            passwordHash: 'fixture-only',
          },
          {
            id: otherId,
            email: 'authz-publish-other-' + suffix + '@example.test',
            role: 'ATHLETE',
            passwordHash: 'fixture-only',
          },
          {
            id: athleteId,
            email: 'authz-publish-athlete-' + suffix + '@example.test',
            role: 'ATHLETE',
            passwordHash: 'fixture-only',
          },
        ],
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      await prisma.trainerProfile.createMany({
        data: [userId, otherId].map((id) => ({
          userId: id,
          isActive: true,
          approvedAt: new Date(),
          approvedById: reviewerId,
        })),
      });
      const relationship = await prisma.trainerAthleteRelationship.create({
        data: { trainerId: userId, athleteId, initiatedById: userId, status: 'ACTIVE' },
      });
      await prisma.exercise.create({
        data: { id: exerciseId, name: 'AUTHZ publication fixture ' + suffix, source: 'GLOBAL' },
      });
      for (const prefix of ['', '/v1']) {
        const program = await prisma.trainingProgram.create({
          data: {
            trainerId: userId,
            versions: {
              create: {
                version: 1,
                title: 'Publication fixture',
                durationWeeks: 2,
                workouts: {
                  create: {
                    weekNumber: 1,
                    dayNumber: 1,
                    title: 'Workout fixture',
                    exercises: {
                      create: {
                        exerciseId,
                        exerciseNameSnapshot: 'Publication exercise',
                        exerciseTypeSnapshot: 'STRENGTH',
                        sets: { create: { setNumber: 1, plannedReps: 8 } },
                      },
                    },
                  },
                },
              },
            },
          },
          include: { versions: true },
        });
        const versionId = program.versions[0].id;
        const path = prefix + '/training-programs/' + program.id + '/versions/' + versionId;
        const body = { trainerAthleteId: relationship.id };
        const readVersion = () =>
          prisma.trainingProgramVersion.findUniqueOrThrow({ where: { id: versionId } });
        const readProgram = () =>
          prisma.trainingProgram.findUniqueOrThrow({ where: { id: program.id } });
        const countAssignments = () =>
          prisma.trainingProgramAssignment.count({ where: { versionId } });

        await compare(() => http.post(path + '/publish'), 401, 'guard');
        await compare(
          () =>
            http
              .post(path + '/publish-reviewed')
              .set('Cookie', cookie)
              .send({ expectedRevision: 'invalid' }),
          400,
          'handler',
        );
        await compare(
          () =>
            http
              .post(path + '/assignments')
              .set('Cookie', cookie)
              .send({}),
          400,
          'handler',
        );
        expect(policy).not.toHaveBeenCalled();
        await compare(
          () => http.post(path + '/publish').set('Authorization', other),
          404,
          'handler',
          () => check(foreign),
        );
        await compare(
          () =>
            http
              .post(path + '/assignments')
              .set('Cookie', cookie)
              .send(body),
          409,
          'handler',
          () => check(principal),
        );
        expect(await countAssignments()).toBe(0);
        expect(await readVersion()).toEqual(program.versions[0]);

        await http
          .post(path + '/publish')
          .set('Authorization', bearer)
          .expect(200);
        check(principal);
        const published = await readVersion();
        expect(published).toMatchObject({ status: 'PUBLISHED', publishedAt: expect.any(Date) });
        expect(await readProgram()).toMatchObject({ trainerId: userId, status: 'PUBLISHED' });
        await compare(
          () => http.post(path + '/publish').set('Cookie', cookie),
          409,
          'handler',
          () => check(principal),
        );
        expect(await readVersion()).toEqual(published);
        await compare(
          () =>
            http
              .post(path + '/assignments')
              .set('Authorization', other)
              .send(body),
          404,
          'handler',
          () => check(foreign),
        );
        expect(await countAssignments()).toBe(0);

        const assigned = await http
          .post(path + '/assignments')
          .set('Cookie', cookie)
          .send(body)
          .expect(201);
        check(principal);
        const assignmentId = assigned.body.id as string;
        const readAssignment = () =>
          prisma.trainingProgramAssignment.findUniqueOrThrow({ where: { id: assignmentId } });
        const active = await readAssignment();
        expect(active).toMatchObject({
          versionId,
          athleteId,
          assignedById: userId,
          trainerAthleteId: relationship.id,
          status: 'ACTIVE',
        });
        await compare(
          () =>
            http
              .post(path + '/assignments')
              .set('Authorization', bearer)
              .send(body),
          409,
          'handler',
          () => check(principal),
        );
        expect(await countAssignments()).toBe(1);
        expect(await readAssignment()).toEqual(active);

        const cancel = prefix + '/training-programs/assignments/' + assignmentId + '/cancel';
        await compare(
          () => http.post(cancel).set('Authorization', other).send({ reason: 'Foreign' }),
          404,
          'handler',
          () => check(foreign),
        );
        expect(await readAssignment()).toEqual(active);
        await http
          .post(cancel)
          .set('Authorization', bearer)
          .send({ reason: 'Owner cancellation' })
          .expect(200);
        check(principal);
        const cancelled = await readAssignment();
        expect(cancelled).toMatchObject({
          status: 'CANCELLED',
          endedById: userId,
          endedAt: expect.any(Date),
          endReason: 'Owner cancellation',
        });
        await compare(
          () => http.post(cancel).set('Cookie', cookie).send({ reason: 'Overwrite attempt' }),
          409,
          'handler',
          () => check(principal),
        );
        expect(await readAssignment()).toEqual(cancelled);
        const events = await prisma.outboxEvent.findMany({
          where: {
            eventKey: {
              in: [
                'program-assignment:' + assignmentId + ':program.assigned:v1',
                'program-assignment:' + assignmentId + ':program.assignment.cancelled:v1',
              ],
            },
          },
        });
        expect(events).toHaveLength(2);
        expect(events.map((event) => event.type).sort()).toEqual(
          ['program.assigned', 'program.assignment.cancelled'].sort(),
        );
        expect(events.every((event) => event.actorUserId === userId)).toBe(true);
      }
    } finally {
      policy.mockRestore();
      await prisma.notification.deleteMany({ where: { recipientId: athleteId } });
      await prisma.outboxEvent.deleteMany({ where: { actorUserId: userId } });
      await prisma.trainingProgramAssignment.deleteMany({
        where: { athleteId, assignedById: userId },
      });
      await prisma.trainingProgramVersion.deleteMany({ where: { program: { trainerId: userId } } });
      await prisma.trainingProgram.deleteMany({ where: { trainerId: userId } });
      await prisma.trainerAthleteRelationship.deleteMany({
        where: { trainerId: userId, athleteId },
      });
      await prisma.exercise.deleteMany({ where: { id: exerciseId } });
      await prisma.trainerProfile.deleteMany({ where: { userId: { in: [userId, otherId] } } });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: { in: [otherId, athleteId, reviewerId] } } });
    }
  }, 30_000);

  it('preserves Inbox mark-read and read-all ownership and visibility fences', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const otherId = randomUUID();
    const policy = vi.spyOn(
      app.get(NotificationOwnerAuthorizationPolicy),
      'requireAccessOwnNotifications',
    );
    const check = (id: string) => {
      expect(policy).toHaveBeenCalledExactlyOnceWith({ id });
      policy.mockClear();
    };
    const seed = (recipientId: string, scope: 'USER' | 'ADMIN' = 'USER') =>
      prisma.notification.create({
        data: {
          recipientId,
          scope,
          eventId: randomUUID(),
          category: 'ACCOUNT',
          type: 'account.security.changed',
          templateKey: 'account.security.changed',
        },
      });
    try {
      await prisma.user.create({
        data: {
          id: otherId,
          email: 'authz-inbox-other-' + suffix + '@example.test',
          role: 'ATHLETE',
          passwordHash: 'fixture-only',
        },
      });
      const other = 'Bearer ' + (await app.get(TokenService).issue(otherId)).accessToken;
      for (const prefix of ['', '/v1']) {
        const path = prefix + '/notifications';
        const own = await seed(userId);
        const second = await seed(userId);
        const hidden = await seed(userId, 'ADMIN');
        const foreign = await seed(otherId);
        const read = (id: string) => prisma.notification.findUniqueOrThrow({ where: { id } });
        const mark = (id: string) => http.patch(path + '/' + id + '/read');
        await compare(() => mark(own.id), 401, 'guard');
        await compare(() => mark('invalid').set('Cookie', cookie), 400, 'handler');
        await compare(
          () => mark(own.id).set('Authorization', other).set('x-inbox-owner', userId),
          409,
          'handler',
        );
        await compare(
          () =>
            http
              .post(path + '/read-all')
              .set('Cookie', cookie)
              .set('x-inbox-owner', otherId),
          409,
          'handler',
        );
        expect(policy).not.toHaveBeenCalled();
        await compare(
          () => mark(own.id).set('Authorization', other),
          404,
          'handler',
          () => check(otherId),
        );
        await compare(
          () => mark(hidden.id).set('Cookie', cookie),
          404,
          'handler',
          () => check(userId),
        );
        expect(await read(own.id)).toEqual(own);
        const marked = await mark(own.id).set('Cookie', cookie).expect(200);
        check(userId);
        expect(marked.body).toMatchObject({ id: own.id, readAt: expect.any(String) });
        const saved = await read(own.id);
        expect(saved.readAt).toBeInstanceOf(Date);
        await http
          .post(path + '/read-all')
          .set('Authorization', bearer)
          .expect(204);
        check(userId);
        expect((await read(second.id)).readAt).toBeInstanceOf(Date);
        expect(await read(own.id)).toEqual(saved);
        expect(await read(foreign.id)).toEqual(foreign);
        expect(await read(hidden.id)).toEqual(hidden);
      }
    } finally {
      policy.mockRestore();
      await prisma.notification.deleteMany({ where: { recipientId: { in: [userId, otherId] } } });
      await app.get(TokenService).revokeAll(otherId);
      await prisma.user.deleteMany({ where: { id: otherId } });
    }
  }, 30_000);

  it('maps service denials to sanitized guest and authenticated errors', async () => {
    const http = request(app.getHttpServer());
    const path = '/authorization-foundation-test/denial';
    for (const [status, code, message] of [
      [401, 'UNAUTHORIZED', 'Unauthorized'],
      [403, 'FORBIDDEN', 'Forbidden'],
    ] as const) {
      const req = http.get(path);
      if (status === 403) req.set('Authorization', bearer);
      const response = await req.expect('Cache-Control', 'no-store').expect(status);
      expect(response.body).toEqual({
        statusCode: status,
        code,
        message,
        requestId: response.headers['x-request-id'],
        timestamp: expect.any(String),
      });
    }
  });

  it('checks route-local policies after the actual ordinary and Admin authentication chain', async () => {
    const admin = await prisma.user.create({
      data: {
        email: 'authz-admin-' + suffix + '@example.test',
        passwordHash: 'fixture-hash',
        role: 'ADMIN',
      },
      select: { id: true },
    });
    adminId = admin.id;
    const sessions = app.get(AdminCookieAuthService).sessions;
    // Synthetic legacy password-only record, issued through the real cookie
    // session service. This does not claim TOTP or membership-v2 proof.
    const issued = await sessions.create(adminId, { metadata: { purpose: 'admin' } });
    const adminCookie = issued.cookie.split(';')[0]!;
    const ordinaryAdmin = await app.get(SessionService).create(adminId);
    const adminToken = 'Bearer ' + (await app.get(TokenService).issue(adminId)).accessToken;
    const http = request(app.getHttpServer());
    await http.get('/authorization-foundation-test/admin').set('Cookie', adminCookie).expect(200);
    await http.get('/authorization-foundation-test/ordinary').set('Cookie', cookie).expect(200);
    await http
      .get('/authorization-foundation-test/ordinary')
      .set('Authorization', bearer)
      .expect(200);
    // An authenticated ordinary ADMIN must be forbidden, not anonymous.
    await http
      .get('/authorization-foundation-test/ordinary')
      .set('Authorization', adminToken)
      .expect(403);
    await http
      .get('/authorization-foundation-test/ordinary')
      .set('Cookie', adminCookie)
      .expect(401);
    await http
      .get('/authorization-foundation-test/admin')
      .set('Cookie', ordinaryAdmin.cookie.split(';')[0]!)
      .expect(401);
    await http
      .get('/authorization-foundation-test/admin')
      .set('Authorization', adminToken)
      .expect(401);
    await http.get('/authorization-foundation-test/admin').set('Cookie', cookie).expect(401);
    await http.get('/authorization-foundation-test/admin').expect(401);
    await http
      .get('/authorization-foundation-test/admin')
      .set('Cookie', adminCookie)
      .set('Origin', 'https://foreign.invalid')
      .expect(403);
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const metrics = '/authorization-foundation-test/admin/metrics';
    try {
      config.set('SUPERADMIN_USER_IDS', '');
      await http.get(metrics).set('Cookie', adminCookie).expect(403);
      config.set('SUPERADMIN_USER_IDS', adminId);
      await http.get(metrics).set('Cookie', adminCookie).expect(200);
      await http.get(metrics).set('Authorization', adminToken).expect(401);
      await http.get(metrics).set('Cookie', ordinaryAdmin.cookie.split(';')[0]!).expect(401);
      config.set('SUPERADMIN_USER_IDS', adminId + ',invalid');
      await http.get(metrics).set('Cookie', adminCookie).expect(403);
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
    }
    await sessions.revoke(issued.session.id, { userId: adminId });
    await http.get('/authorization-foundation-test/admin').set('Cookie', adminCookie).expect(401);
  });

  it('executes Admin session and inbox checks once, after the appropriate realm, origin and owner checks', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const sessions = app.get(AdminCookieAuthService).sessions;
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const id = randomUUID();
    const principal = { realm: 'admin', id, role: 'ADMIN', assurance: 'legacy-password' };
    const local = vi.spyOn(app.get(AdminSessionAuthorizationPolicy), 'requireOwnSession');
    const deferred = vi.spyOn(app.get(AdminInboxAuthorizationPolicy), 'requireReadInbox');
    try {
      await prisma.user.create({
        data: {
          id,
          email: 'authz-order-' + suffix + '@example.test',
          passwordHash: 'fixture-only',
          role: 'ADMIN',
        },
      });
      const issued = await sessions.create(id, { metadata: { purpose: 'admin' } });
      const adminCookie = issued.cookie.split(';')[0]!;
      const checkInbox = () => {
        expect(deferred).toHaveBeenCalledExactlyOnceWith(principal);
        deferred.mockClear();
      };
      for (const prefix of ['', '/v1']) {
        const session = () => http.get(prefix + '/auth/admin-session');
        const inbox = () =>
          http.get(prefix + '/admin/notifications/unread-count').set('Cookie', adminCookie);
        config.set('SUPERADMIN_USER_IDS', '');
        await compare(() => session().set('Cookie', cookie), 401, 'guard');
        await compare(
          () => session().set('Cookie', adminCookie).set('Origin', 'https://foreign.invalid'),
          403,
          'guard',
        );
        expect(local).not.toHaveBeenCalled();
        await compare(
          () => session().set('Cookie', adminCookie),
          200,
          'handler',
          (response) => {
            expect(response.body).toEqual({ id, role: 'ADMIN' });
            expect(local).toHaveBeenCalledExactlyOnceWith(principal);
            local.mockClear();
          },
        );
        await compare(() => inbox().query({ unexpected: 'value' }), 400, 'handler');
        await compare(() => inbox().set('x-inbox-owner', userId), 409, 'handler');
        expect(deferred).not.toHaveBeenCalled();
        await compare(inbox, 403, 'handler', checkInbox);
        config.set('SUPERADMIN_USER_IDS', id);
        await compare(inbox, 200, 'handler', checkInbox);
        expect(local).not.toHaveBeenCalled();
      }
      await sessions.revoke(issued.session.id, { userId: id });
      for (const prefix of ['', '/v1']) {
        await compare(
          () => http.get(prefix + '/admin/notifications/unread-count').set('Cookie', adminCookie),
          401,
          'guard',
        );
      }
      expect(deferred).not.toHaveBeenCalled();
    } finally {
      local.mockRestore();
      deferred.mockRestore();
      config.set('SUPERADMIN_USER_IDS', previous);
      await sessions.revokeAll(id);
      await prisma.user.deleteMany({ where: { id } });
    }
  }, 30_000);

  it('preserves Admin trainer decisions with current operator permission and persisted effects', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const sessions = app.get(AdminCookieAuthService).sessions;
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const id = randomUUID();
    const applicants = Array.from({ length: 4 }, () => randomUUID());
    const policy = vi.spyOn(app.get(TrainerReviewAuthorizationPolicy), 'requireDecide');
    const principal = { realm: 'admin', id, role: 'ADMIN', assurance: 'legacy-password' };
    const check = () => {
      expect(policy).toHaveBeenCalledExactlyOnceWith(principal);
      policy.mockClear();
    };
    const reason = { reason: 'Verified qualifications and paperwork' };
    try {
      await prisma.user.createMany({
        data: [id, ...applicants].map((userId) => ({
          id: userId,
          email: 'authz-review-' + userId + '@example.test',
          passwordHash: 'fixture-only',
          role: userId === id ? ('ADMIN' as const) : ('ATHLETE' as const),
          emailVerified: true,
        })),
      });
      const adminCookie = (
        await sessions.create(id, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!;
      const ordinary = (await app.get(SessionService).create(id)).cookie.split(';')[0]!;
      const token = 'Bearer ' + (await app.get(TokenService).issue(id)).accessToken;
      for (const [index, prefix] of ['', '/v1'].entries()) {
        const approved = await prisma.trainerApplication.create({
          data: { userId: applicants[index * 2] },
        });
        const rejected = await prisma.trainerApplication.create({
          data: { userId: applicants[index * 2 + 1] },
        });
        const call = (applicationId: string, action: string) =>
          http.post(prefix + '/admin/trainer-applications/' + applicationId + '/' + action);
        const read = (applicationId: string) =>
          prisma.trainerApplication.findUniqueOrThrow({ where: { id: applicationId } });
        config.set('SUPERADMIN_USER_IDS', '');
        await compare(() => call(approved.id, 'approve').send(reason), 401, 'guard');
        await compare(
          () => call(approved.id, 'approve').set('Cookie', ordinary).send(reason),
          401,
          'guard',
        );
        await compare(
          () => call(approved.id, 'approve').set('Authorization', token).send(reason),
          401,
          'guard',
        );
        await compare(
          () =>
            call(approved.id, 'approve')
              .set('Cookie', adminCookie)
              .set('Origin', 'https://foreign.invalid')
              .send(reason),
          401,
          'guard',
        );
        await compare(
          () => call(approved.id, 'approve').set('Cookie', adminCookie).send({}),
          400,
          'handler',
        );
        expect(policy).not.toHaveBeenCalled();
        await compare(
          () => call(approved.id, 'approve').set('Cookie', adminCookie).send(reason),
          403,
          'handler',
          check,
        );
        expect(await read(approved.id)).toEqual(approved);
        expect(
          await prisma.trainerProfile.findUnique({ where: { userId: approved.userId } }),
        ).toBeNull();
        config.set('SUPERADMIN_USER_IDS', id);
        await call(approved.id, 'approve').set('Cookie', adminCookie).send(reason).expect(200);
        check();
        const granted = await read(approved.id);
        expect(granted).toMatchObject({
          status: 'APPROVED',
          reviewerId: id,
          reviewedAt: expect.any(Date),
          reviewReason: reason.reason,
        });
        expect(
          await prisma.trainerProfile.findUniqueOrThrow({ where: { userId: approved.userId } }),
        ).toMatchObject({ isActive: true, approvedById: id });
        config.set('SUPERADMIN_USER_IDS', '');
        await compare(
          () => call(approved.id, 'revoke').set('Cookie', adminCookie).send(reason),
          403,
          'handler',
          check,
        );
        expect(await read(approved.id)).toEqual(granted);
        expect(
          await prisma.trainerProfile.findUniqueOrThrow({ where: { userId: approved.userId } }),
        ).toMatchObject({ isActive: true });
        config.set('SUPERADMIN_USER_IDS', id);
        await call(approved.id, 'revoke').set('Cookie', adminCookie).send(reason).expect(200);
        check();
        const revoked = await read(approved.id);
        expect(revoked).toMatchObject({
          status: 'REVOKED',
          revokedById: id,
          revokedAt: expect.any(Date),
          revokeReason: reason.reason,
        });
        expect(
          await prisma.trainerProfile.findUniqueOrThrow({ where: { userId: approved.userId } }),
        ).toMatchObject({ isActive: false, revokedById: id });
        await compare(
          () =>
            call(approved.id, 'revoke')
              .set('Cookie', adminCookie)
              .send({ reason: 'Different revocation reason' }),
          409,
          'handler',
          check,
        );
        expect(await read(approved.id)).toEqual(revoked);
        await call(rejected.id, 'reject').set('Cookie', adminCookie).send(reason).expect(200);
        check();
        expect(await read(rejected.id)).toMatchObject({
          status: 'REJECTED',
          reviewerId: id,
          reviewReason: reason.reason,
        });
        expect(
          await prisma.trainerProfile.findUnique({ where: { userId: rejected.userId } }),
        ).toBeNull();
        const events = await prisma.outboxEvent.findMany({
          where: {
            eventKey: {
              in: [
                'trainer-application:' + approved.id + ':trainer.application.reviewed:v1',
                'trainer-application:' + approved.id + ':trainer.application.revoked:v1',
                'trainer-application:' + rejected.id + ':trainer.application.reviewed:v1',
              ],
            },
          },
        });
        expect(events).toHaveLength(3);
        expect(events.every((event) => event.actorUserId === id)).toBe(true);
      }
    } finally {
      policy.mockRestore();
      config.set('SUPERADMIN_USER_IDS', previous);
      await prisma.outboxEvent.deleteMany({ where: { actorUserId: id } });
      await prisma.trainerApplication.deleteMany({ where: { userId: { in: applicants } } });
      await prisma.trainerProfile.deleteMany({ where: { userId: { in: applicants } } });
      await sessions.revokeAll(id);
      await app.get(SessionService).revokeAll(id);
      await app.get(TokenService).revokeAll(id);
      await prisma.user.deleteMany({ where: { id: { in: [id, ...applicants] } } });
    }
  }, 30_000);

  it('preserves Admin Inbox mutations and permission withdrawal with unchanged session credentials', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const sessions = app.get(AdminCookieAuthService).sessions;
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const id = randomUUID();
    const otherId = randomUUID();
    const applicantId = randomUUID();
    const policy = vi.spyOn(app.get(AdminInboxAuthorizationPolicy), 'requireMarkRead');
    const check = () => {
      expect(policy).toHaveBeenCalledExactlyOnceWith({
        realm: 'admin',
        id,
        role: 'ADMIN',
        assurance: 'legacy-password',
      });
      policy.mockClear();
    };
    try {
      await prisma.user.createMany({
        data: [id, otherId, applicantId].map((userId) => ({
          id: userId,
          email: 'authz-admin-inbox-' + userId + '@example.test',
          passwordHash: 'fixture-only',
          emailVerified: true,
          role: userId === applicantId ? ('ATHLETE' as const) : ('ADMIN' as const),
        })),
      });
      const application = await prisma.trainerApplication.create({ data: { userId: applicantId } });
      const adminCookie = (
        await sessions.create(id, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!;
      const seed = (recipientId: string) =>
        prisma.notification.create({
          data: {
            recipientId,
            eventId: randomUUID(),
            scope: 'ADMIN',
            category: 'ACCOUNT',
            type: 'admin.trainer.review.required',
            templateKey: 'admin.trainer.review.required',
            trainerApplicationId: application.id,
          },
        });
      for (const prefix of ['', '/v1']) {
        const own = await seed(id);
        const second = await seed(id);
        const foreign = await seed(otherId);
        const read = (notificationId: string) =>
          prisma.notification.findUniqueOrThrow({ where: { id: notificationId } });
        const path = prefix + '/admin/notifications';
        const mark = (notificationId: string) => http.patch(path + '/' + notificationId + '/read');
        const all = () => http.post(path + '/read-all').set('Cookie', adminCookie);
        config.set('SUPERADMIN_USER_IDS', '');
        await compare(() => mark(own.id).set('Cookie', cookie), 401, 'guard');
        await compare(() => mark('invalid').set('Cookie', adminCookie), 400, 'handler');
        await compare(() => all().set('x-inbox-owner', otherId), 409, 'handler');
        expect(policy).not.toHaveBeenCalled();
        await compare(() => mark(own.id).set('Cookie', adminCookie), 403, 'handler', check);
        expect(await read(own.id)).toEqual(own);
        config.set('SUPERADMIN_USER_IDS', id + ',' + otherId);
        await compare(() => mark(foreign.id).set('Cookie', adminCookie), 404, 'handler', check);
        await mark(own.id).set('Cookie', adminCookie).expect(200);
        check();
        const saved = await read(own.id);
        expect(saved.readAt).toBeInstanceOf(Date);
        config.set('SUPERADMIN_USER_IDS', otherId);
        await compare(all, 403, 'handler', check);
        expect(await read(second.id)).toEqual(second);
        config.set('SUPERADMIN_USER_IDS', id + ',' + otherId);
        await all().expect(204);
        check();
        expect((await read(second.id)).readAt).toBeInstanceOf(Date);
        expect(await read(own.id)).toEqual(saved);
        expect(await read(foreign.id)).toEqual(foreign);
      }
    } finally {
      policy.mockRestore();
      config.set('SUPERADMIN_USER_IDS', previous);
      await prisma.notification.deleteMany({ where: { recipientId: { in: [id, otherId] } } });
      await prisma.trainerApplication.deleteMany({ where: { userId: applicantId } });
      await sessions.revokeAll(id);
      await prisma.user.deleteMany({ where: { id: { in: [id, otherId, applicantId] } } });
    }
  }, 30_000);

  it('revokes only the caller Admin sessions through the real route-local policy', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const sessions = app.get(AdminCookieAuthService).sessions;
    const id = randomUUID();
    const otherId = randomUUID();
    const policy = vi.spyOn(app.get(AdminSessionAuthorizationPolicy), 'requireOwnSession');
    try {
      await prisma.user.createMany({
        data: [id, otherId].map((userId) => ({
          id: userId,
          email: 'authz-revoke-session-' + userId + '@example.test',
          passwordHash: 'fixture-only',
          role: 'ADMIN' as const,
        })),
      });
      const issue = async (userId: string) =>
        (await sessions.create(userId, { metadata: { purpose: 'admin' } })).cookie.split(';')[0]!;
      const ordinary = (await app.get(SessionService).create(id)).cookie.split(';')[0]!;
      const token = 'Bearer ' + (await app.get(TokenService).issue(id)).accessToken;
      const foreign = await issue(otherId);
      const where = { userId: id, metadata: { path: ['purpose'], equals: 'admin' } };
      for (const prefix of ['', '/v1']) {
        const first = await issue(id);
        const second = await issue(id);
        const revoke = () => http.post(prefix + '/auth/admin-sessions/revoke-all');
        await compare(() => revoke().set('Cookie', ordinary), 401, 'guard');
        await compare(() => revoke().set('Authorization', token), 401, 'guard');
        await compare(
          () => revoke().set('Cookie', first).set('Origin', 'https://foreign.invalid'),
          401,
          'guard',
        );
        expect(policy).not.toHaveBeenCalled();
        await compare(
          () => revoke().set('Cookie', first).set('Referer', 'https://foreign.invalid/'),
          403,
          'guard',
        );
        expect(policy).not.toHaveBeenCalled();
        expect(await prisma.session.count({ where })).toBe(2);
        await revoke().set('Cookie', first).expect(204);
        expect(policy).toHaveBeenCalledExactlyOnceWith({
          realm: 'admin',
          id,
          role: 'ADMIN',
          assurance: 'legacy-password',
        });
        policy.mockClear();
        expect(await prisma.session.count({ where })).toBe(0);
        for (const revoked of [first, second]) {
          await compare(() => revoke().set('Cookie', revoked), 401, 'guard');
        }
        expect(policy).not.toHaveBeenCalled();
        await http
          .get(prefix + '/users/me')
          .set('Cookie', ordinary)
          .expect(200);
        await http
          .get(prefix + '/users/me')
          .set('Authorization', token)
          .expect(200);
        await http
          .get(prefix + '/auth/admin-session')
          .set('Cookie', foreign)
          .expect(200);
        expect(policy).toHaveBeenCalledExactlyOnceWith({
          realm: 'admin',
          id: otherId,
          role: 'ADMIN',
          assurance: 'legacy-password',
        });
        policy.mockClear();
      }
    } finally {
      policy.mockRestore();
      await sessions.revokeAll(id);
      await sessions.revokeAll(otherId);
      await app.get(SessionService).revokeAll(id);
      await app.get(TokenService).revokeAll(id);
      await prisma.user.deleteMany({ where: { id: { in: [id, otherId] } } });
    }
  }, 30_000);

  it('preserves real TOTP assurance and rejects pending, recovery and dormant membership credentials', async () => {
    const http = request(app.getHttpServer());
    const compare = compareAuthorizationResponses(app);
    const config = app.get(ConfigService);
    const previousKeyring = config.get('MFA_ENCRYPTION_KEYS');
    const previousAllowlist = config.get('SUPERADMIN_USER_IDS');
    const legacyId = randomUUID();
    const membershipId = randomUUID();
    const ids = [legacyId, membershipId];
    const password = 'Test-only authorization MFA password';
    const passwords = app.get(PasswordHasher);
    const sessions = app.get(AdminCookieAuthService).sessions;
    const enrollment = app.get(AdminMfaEnrollmentService);
    const challenge = app.get(AdminMfaChallengeService);
    const own = vi.spyOn(app.get(AdminSessionAuthorizationPolicy), 'requireOwnSession');
    const inbox = vi.spyOn(app.get(AdminInboxAuthorizationPolicy), 'requireReadInbox');
    const principal = { realm: 'admin', id: legacyId, role: 'ADMIN', assurance: 'totp' };
    const noPolicy = () => {
      expect(own).not.toHaveBeenCalled();
      expect(inbox).not.toHaveBeenCalled();
    };
    const checkOwn = () => {
      expect(own).toHaveBeenCalledExactlyOnceWith(principal);
      own.mockClear();
    };
    const checkInbox = () => {
      expect(inbox).toHaveBeenCalledExactlyOnceWith(principal);
      inbox.mockClear();
    };
    const cookieFor = (token: string) => '__Host-admin-sid=' + token;
    const deny = async (credential: string) => {
      for (const prefix of ['', '/v1']) {
        await compare(
          () => http.get(prefix + '/auth/admin-session').set('Cookie', credential),
          401,
          'guard',
        );
        await compare(
          () => http.get(prefix + '/admin/notifications/unread-count').set('Cookie', credential),
          401,
          'guard',
        );
      }
      noPolicy();
    };
    try {
      config.set(
        'MFA_ENCRYPTION_KEYS',
        createHash('sha256').update('authorization MFA test fixture').digest('base64url'),
      );
      config.set('SUPERADMIN_USER_IDS', legacyId + ',' + membershipId);
      const passwordHash = await passwords.hash(password);
      await prisma.user.createMany({
        data: ids.map((id) => ({
          id,
          email: 'authz-real-mfa-' + id + '@example.test',
          passwordHash,
          role: 'ADMIN' as const,
        })),
      });
      const enroll = async (userId: string) => {
        const issued = await sessions.create(userId, { metadata: { purpose: 'admin' } });
        const actor = { userId, sessionId: issued.session.id };
        const started = await enrollment.begin(actor, password);
        const confirmed = await confirmPreviousTotpStep(started.secret, (code) =>
          enrollment.confirm(actor, code),
        );
        if (!confirmed) throw new Error('AUTHZ test enrollment failed');
        return { secret: started.secret, recoveryCode: confirmed.recoveryCodes[0]! };
      };
      const legacy = await enroll(legacyId);
      const pending = await challenge.begin(legacyId, password);
      if (!pending) throw new Error('AUTHZ legacy challenge failed');
      await deny(cookieFor(pending.token));
      const verified = await challenge.complete(pending.token, { code: codeAt(legacy.secret) });
      if (!verified) throw new Error('AUTHZ legacy proof failed');
      expect(verified.session.metadata).toMatchObject({
        adminMfaFlow: 'challenge-v1',
        adminMfaMethod: 'totp',
      });
      expect(await prisma.session.findUnique({ where: { id: pending.session.id } })).toBeNull();
      await deny(cookieFor(pending.token));
      const credential = cookieFor(verified.token);
      for (const prefix of ['', '/v1']) {
        await compare(
          () => http.get(prefix + '/auth/admin-session').set('Cookie', credential),
          200,
          'handler',
          (response) => {
            expect(response.body).toEqual({ id: legacyId, role: 'ADMIN' });
            checkOwn();
          },
        );
        await compare(
          () => http.get(prefix + '/admin/notifications/unread-count').set('Cookie', credential),
          200,
          'handler',
          checkInbox,
        );
        config.set('SUPERADMIN_USER_IDS', membershipId);
        await compare(
          () => http.get(prefix + '/admin/notifications/unread-count').set('Cookie', credential),
          403,
          'handler',
          checkInbox,
        );
        await http
          .get(prefix + '/auth/admin-session')
          .set('Cookie', credential)
          .expect(200);
        checkOwn();
        config.set('SUPERADMIN_USER_IDS', legacyId + ',' + membershipId);
        await compare(() => http.get(prefix + '/users/me').set('Cookie', credential), 401, 'guard');
        await compare(
          () => http.get(prefix + '/users/me').set('Cookie', '__Host-sid=' + verified.token),
          401,
          'guard',
        );
        noPolicy();
      }

      // Membership-v2 is intentionally NOT registered as live HTTP authority.
      // Produce a real isolated proof, not a forged session metadata fixture.
      await prisma.adminMembership.create({
        data: {
          userId: membershipId,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: legacyId,
        },
      });
      const member = await enroll(membershipId);
      const dormant = new PersistedAdminMfaChallengeService(
        prisma,
        app.get<AdminMembershipReader>(ADMIN_MEMBERSHIP_READER),
        app.get(PrismaMfaStore),
        passwords,
        app.get(AuthAccountThrottleService),
        config,
      );
      const memberPending = await dormant.begin(membershipId, password);
      if (!memberPending) throw new Error('AUTHZ membership challenge failed');
      const memberVerified = await dormant.complete(memberPending.token, codeAt(member.secret));
      if (!memberVerified) throw new Error('AUTHZ membership proof failed');
      expect(memberVerified.session.metadata).toMatchObject({
        adminMfaFlow: 'membership-v2',
        adminMfaMethod: 'totp',
      });
      await deny(cookieFor(memberVerified.token));
      expect(
        await prisma.session.findUnique({ where: { id: memberVerified.session.id } }),
      ).toMatchObject({ mfa: 'verified', userId: membershipId });

      const recoveryPending = await challenge.begin(legacyId, password);
      if (!recoveryPending) throw new Error('AUTHZ recovery challenge failed');
      const recovery = await challenge.complete(recoveryPending.token, {
        recoveryCode: legacy.recoveryCode,
      });
      if (!recovery) throw new Error('AUTHZ recovery proof failed');
      expect(recovery.session.metadata).toMatchObject({ adminMfaMethod: 'recovery' });
      await deny(cookieFor(recovery.token));
      await deny(credential);
      expect(await prisma.session.findUnique({ where: { id: verified.session.id } })).toBeNull();
    } finally {
      own.mockRestore();
      inbox.mockRestore();
      config.set('MFA_ENCRYPTION_KEYS', previousKeyring);
      config.set('SUPERADMIN_USER_IDS', previousAllowlist);
      await prisma.outboxEvent.deleteMany({ where: { actorUserId: { in: ids } } });
      await prisma.mfaLifecycleAudit.deleteMany({ where: { userId: { in: ids } } });
      await prisma.adminMembership.deleteMany({ where: { userId: membershipId } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }, 60_000);

  it('preserves realm and operator denial across all 24 live Admin business operations', async () => {
    const admin = await prisma.user.create({
      data: {
        email: 'authz-admin-matrix-' + suffix + '@example.test',
        passwordHash: 'fixture-hash',
        role: 'ADMIN',
      },
      select: { id: true },
    });
    const sessions = app.get(AdminCookieAuthService).sessions;
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    try {
      const issued = await sessions.create(admin.id, { metadata: { purpose: 'admin' } });
      const adminCookie = issued.cookie.split(';')[0]!;
      const ordinaryAdmin = (await app.get(SessionService).create(admin.id)).cookie.split(';')[0]!;
      const adminToken = 'Bearer ' + (await app.get(TokenService).issue(admin.id)).accessToken;
      const missing = randomUUID();
      const http = request(app.getHttpServer());
      const operations = [
        ['get', '/admin/dashboard/metrics', 200],
        ['get', '/admin/users', 200],
        ['get', '/admin/users/' + userId, 200],
        ['get', '/admin/trainer-applications', 200],
        ['get', '/admin/notifications', 200],
        ['get', '/admin/notifications/unread-count', 200],
        ['get', '/admin/notifications/' + missing, 404],
        ['patch', '/admin/notifications/' + missing + '/read', null],
        ['post', '/admin/notifications/read-all', null],
        ['post', '/admin/trainer-applications/' + missing + '/approve', null],
        ['post', '/admin/trainer-applications/' + missing + '/reject', null],
        ['post', '/admin/trainer-applications/' + missing + '/revoke', null],
      ] as const;
      const call = (method: 'get' | 'post' | 'patch', path: string) => {
        const req = http[method](path);
        return method === 'post' && path.includes('/trainer-applications/')
          ? req.send({ reason: 'Verified qualifications' })
          : req;
      };

      config.set('SUPERADMIN_USER_IDS', admin.id);
      // Both existing URI forms and all business operations must keep their
      // dedicated Admin realm. Denied writes use a missing resource or no body.
      for (const prefix of ['', '/v1']) {
        for (const [method, path, allowedRead] of operations) {
          const uri = prefix + path;
          await call(method, uri).expect('Cache-Control', 'no-store').expect(401);
          await call(method, uri).set('Cookie', cookie).expect(401);
          await call(method, uri).set('Cookie', ordinaryAdmin).expect(401);
          await call(method, uri).set('Authorization', adminToken).expect(401);
          if (allowedRead !== null) {
            await call(method, uri).set('Cookie', adminCookie).expect(allowedRead);
          }
        }
      }

      config.set('SUPERADMIN_USER_IDS', '');
      for (const prefix of ['', '/v1']) {
        // Console eligibility remains distinct from elevated business rights.
        await http
          .get(prefix + '/auth/admin-session')
          .set('Cookie', adminCookie)
          .expect(200, { id: admin.id, role: 'ADMIN' });
        for (const [method, path] of operations) {
          const denied = await call(method, prefix + path)
            .set('Cookie', adminCookie)
            .expect('Cache-Control', 'no-store')
            .expect(403);
          expect(denied.body).toMatchObject({
            statusCode: 403,
            code: 'FORBIDDEN',
            message: 'Insufficient administrative permissions',
          });
          expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
        }
      }
      config.set('SUPERADMIN_USER_IDS', admin.id);
      await sessions.revoke(issued.session.id, { userId: admin.id });
      for (const prefix of ['', '/v1']) {
        for (const [method, path] of operations) {
          await call(method, prefix + path)
            .set('Cookie', adminCookie)
            .expect(401);
        }
      }
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
      await sessions.revokeAll(admin.id);
      await app.get(TokenService).revokeAll(admin.id);
      await app.get(SessionService).revokeAll(admin.id);
      await prisma.user.deleteMany({ where: { id: admin.id } });
    }
  }, 60_000);
});
