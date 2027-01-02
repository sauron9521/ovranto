import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';

import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { createOpenApiDocument, enableOpenApi } from '../../../src/infra/openapi/openapi.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

/**
 * Validate the response as an API consumer receives it, against the schema
 * actually exported to OpenAPI (not a second hand-written response fixture).
 */
type Schema = {
  $ref?: string;
  type?: string;
  format?: string;
  writeOnly?: boolean;
  minLength?: number;
  nullable?: boolean;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: Schema;
  oneOf?: Schema[];
  allOf?: Schema[];
};
type OpenApiDocument = {
  paths?: Record<
    string,
    Record<
      string,
      {
        operationId?: string;
        tags?: string[];
        security?: Record<string, string[]>[];
        requestBody?: { content?: Record<string, { schema?: Schema }> };
        responses?: Record<
          string,
          {
            description?: string;
            content?: Record<string, { schema?: Schema }>;
          }
        >;
      }
    >
  >;
  components?: { schemas?: Record<string, Schema> };
};

function assertValidResponse(
  value: unknown,
  schema: Schema,
  document: OpenApiDocument,
  path = '$',
): void {
  if (schema.$ref) {
    const prefix = '#/components/schemas/';
    expect(schema.$ref.startsWith(prefix), `Unsupported reference at ${path}`).toBe(true);
    const name = schema.$ref.slice(prefix.length).replaceAll('~1', '/').replaceAll('~0', '~');
    const target = document.components?.schemas?.[name];
    expect(target, `Missing OpenAPI component ${name}`).toBeDefined();
    assertValidResponse(value, target!, document, path);
    return;
  }

  if (value === null) {
    expect(schema.nullable, `Unexpected null at ${path}`).toBe(true);
    return;
  }

  if (schema.allOf) {
    for (const variant of schema.allOf) {
      assertValidResponse(value, variant, document, path);
    }
    return;
  }

  if (schema.oneOf) {
    let matches = 0;
    for (const variant of schema.oneOf) {
      try {
        assertValidResponse(value, variant, document, path);
        matches++;
      } catch {
        // A union alternative may intentionally exclude redacted properties.
      }
    }
    expect(matches, `Expected exactly one matching union variant at ${path}`).toBe(1);
    return;
  }

  if (schema.enum) {
    expect(schema.enum, `Invalid enum at ${path}`).toContain(value);
  }

  if (schema.type === 'object') {
    expect(
      value !== null && typeof value === 'object' && !Array.isArray(value),
      `Expected object at ${path}`,
    ).toBe(true);
    const record = value as Record<string, unknown>;
    const properties = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      expect(Object.hasOwn(record, key), `Missing required property ${path}.${key}`).toBe(true);
    }
    if (schema.additionalProperties === false) {
      expect(Object.keys(record).sort(), `Unexpected response fields at ${path}`).toEqual(
        Object.keys(properties).sort(),
      );
    }
    for (const [key, fieldSchema] of Object.entries(properties)) {
      if (Object.hasOwn(record, key)) {
        assertValidResponse(record[key], fieldSchema, document, `${path}.${key}`);
      }
    }
    return;
  }

  if (schema.type === 'array') {
    expect(Array.isArray(value), `Expected array at ${path}`).toBe(true);
    expect(schema.items, `No array item schema at ${path}`).toBeDefined();
    for (const [index, item] of (value as unknown[]).entries()) {
      assertValidResponse(item, schema.items!, document, `${path}[${index}]`);
    }
    return;
  }

  if (schema.type === 'string') {
    expect(typeof value, `Expected string at ${path}`).toBe('string');
    if (schema.format === 'uuid') {
      expect(value as string, `Invalid UUID at ${path}`).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
    }
    if (schema.format === 'date-time') {
      expect(Number.isNaN(Date.parse(value as string)), `Invalid date-time at ${path}`).toBe(false);
    }
    return;
  }

  if (schema.type === 'integer' || schema.type === 'number') {
    expect(typeof value, `Expected number at ${path}`).toBe('number');
    if (schema.type === 'integer') {
      expect(Number.isInteger(value), `Expected integer at ${path}`).toBe(true);
    }
    return;
  }

  if (schema.type === 'boolean') {
    expect(typeof value, `Expected boolean at ${path}`).toBe('boolean');
  }
}

function responseSchema(
  document: OpenApiDocument,
  path: string,
  method: string,
  status: number,
): Schema {
  const schema =
    document.paths?.[path]?.[method]?.responses?.[String(status)]?.content?.['application/json']
      ?.schema;
  expect(
    schema,
    `OpenAPI response missing: ${method.toUpperCase()} ${path} (${status})`,
  ).toBeDefined();
  return schema!;
}

describe('OpenAPI / HTTP contract regression (PostgreSQL)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let exerciseId: string;
  let document: OpenApiDocument;
  const name = `OpenAPI E2E ${randomUUID()}`;

  beforeAll(async () => {
    useTestDatabase();
    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    enableOpenApi(app);
    await app.init();

    document = createOpenApiDocument(app) as unknown as OpenApiDocument;
    prisma = app.get(PrismaService);
    const muscleGroup = await prisma.muscleGroup.upsert({
      where: { slug: 'chest' },
      update: {},
      create: { name: 'Chest', slug: 'chest' },
    });
    const exercise = await prisma.exercise.create({
      data: {
        name,
        slug: `openapi-e2e-${randomUUID()}`,
        source: 'GLOBAL',
        exerciseType: 'STRENGTH',
        muscleGroups: {
          create: [{ role: 'PRIMARY', muscleGroupId: muscleGroup.id }],
        },
      },
      select: { id: true },
    });
    exerciseId = exercise.id;
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && exerciseId) {
        await prisma.exercise.delete({ where: { id: exerciseId } });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it('keeps persisted Admin TOTP completion outside the standard API composition', async () => {
    const path = '/v1/auth/admin-mfa/totp';
    expect(document.paths?.[path]).toBeUndefined();
    await request(app!.getHttpServer()).post(path).send({ code: '000000' }).expect(404);
  });

  it('documents every existing non-204 success response with content or an intentional void description', () => {
    const missing: string[] = [];
    for (const [path, methods] of Object.entries(document.paths ?? {})) {
      for (const [method, operation] of Object.entries(methods)) {
        for (const [status, response] of Object.entries(operation.responses ?? {})) {
          if (
            status.startsWith('2') &&
            status !== '204' &&
            !Object.values(response.content ?? {}).some((content) => content.schema)
          ) {
            missing.push(method + ' ' + path + ' ' + status);
            expect(response.description).toContain('no response body');
          }
        }
      }
    }
    expect(missing.sort()).toEqual([
      'post /auth/email/verification 202',
      'post /auth/password-reset/forgot 202',
      'post /v1/auth/email/verification 202',
      'post /v1/auth/password-reset/forgot 202',
    ]);
    const avatar = document.paths?.['/avatars/{key}']?.get?.responses?.['200']?.content;
    expect(Object.keys(avatar ?? {}).sort()).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    for (const media of Object.values(avatar ?? {})) {
      expect(media.schema).toEqual({ type: 'string', format: 'binary' });
    }
    expect(responseSchema(document, '/users/me', 'patch', 200)).toEqual(
      responseSchema(document, '/users/me', 'get', 200),
    );
  });

  it('validates actual health, profile update, session list and measurement CRUD JSON against OpenAPI', async () => {
    const http = request(app!.getHttpServer());
    for (const path of ['/health/live', '/health/ready']) {
      const res = await http.get(path);
      expect(res.status).toBe(200);
      assertValidResponse(res.body, responseSchema(document, path, 'get', 200), document);
    }
    const password = 'OpenAPI-Contract-Strong-123!';
    const email = 'openapi-contract-' + randomUUID() + '@example.test';
    const user = await prisma.user.create({
      data: { email, passwordHash: await app!.get(PasswordHasher).hash(password), role: 'ATHLETE' },
      select: { id: true },
    });
    try {
      const login = await http
        .post('/auth/login')
        .set('User-Agent', 'OpenAPI contract fixture')
        .send({ email, password });
      expect(login.status).toBe(200);
      const headers = login.headers['set-cookie'];
      const cookie = (Array.isArray(headers) ? headers : headers ? [headers] : [])
        .map((value) => value.split(';')[0])
        .find((value) => value?.startsWith('__Host-sid='));
      expect(cookie).toBeDefined();
      const profile = await http
        .patch('/users/me')
        .set('Cookie', cookie!)
        .send({ height: 193, weight: 81.25, birthday: '1998-01-01' });
      expect(profile.status).toBe(200);
      assertValidResponse(
        profile.body,
        responseSchema(document, '/users/me', 'patch', 200),
        document,
      );
      expect(profile.body.profile).toMatchObject({
        height: 193,
        weight: 81.25,
        birthday: '1998-01-01',
      });
      expect(profile.body).not.toHaveProperty('passwordHash');
      expect(profile.body.profile).not.toHaveProperty('avatarKey');
      const sessions = await http.get('/auth/sessions').set('Cookie', cookie!);
      expect(sessions.status).toBe(200);
      expect(sessions.body).toHaveLength(1);
      assertValidResponse(
        sessions.body,
        responseSchema(document, '/auth/sessions', 'get', 200),
        document,
      );
      expect(sessions.body[0].current).toBe(true);
      const versionedSessions = await http
        .get('/v1/auth/sessions')
        .set('Cookie', cookie!)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      assertValidResponse(
        versionedSessions.body,
        responseSchema(document, '/v1/auth/sessions', 'get', 200),
        document,
      );
      expect(versionedSessions.body).toEqual([
        expect.objectContaining({
          id: sessions.body[0].id,
          createdAt: sessions.body[0].createdAt,
          current: true,
        }),
      ]);
      await http.get('/v1/auth/sessions').expect('Cache-Control', 'no-store').expect(401);
      await http.get('/v2/auth/sessions').set('Cookie', cookie!).expect(404);

      const created = await http
        .post('/body-measurements')
        .set('Cookie', cookie!)
        .send({ weightKg: 81.25 });
      expect(created.status).toBe(201);
      assertValidResponse(
        created.body,
        responseSchema(document, '/body-measurements', 'post', 201),
        document,
      );
      expect(created.body.weightKg).toBe(81.25);
      expect(created.body.bodyFatPct).toBeNull();
      const list = await http.get('/body-measurements').set('Cookie', cookie!);
      expect(list.status).toBe(200);
      assertValidResponse(
        list.body,
        responseSchema(document, '/body-measurements', 'get', 200),
        document,
      );
      expect(list.body.data).toHaveLength(1);
      const detailPath = '/body-measurements/' + created.body.id;
      const detail = await http.get(detailPath).set('Cookie', cookie!);
      expect(detail.status).toBe(200);
      assertValidResponse(
        detail.body,
        responseSchema(document, '/body-measurements/{id}', 'get', 200),
        document,
      );
      const updated = await http.patch(detailPath).set('Cookie', cookie!).send({ waistCm: 82.5 });
      expect(updated.status).toBe(200);
      assertValidResponse(
        updated.body,
        responseSchema(document, '/body-measurements/{id}', 'patch', 200),
        document,
      );
      expect(updated.body.waistCm).toBe(82.5);
    } finally {
      await prisma.bodyMeasurement.deleteMany({ where: { userId: user.id } });
      await prisma.profile.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  }, 30_000);

  it('publishes OVRANTO branding without changing the API documentation URLs', async () => {
    const json = await request(app!.getHttpServer()).get('/api/openapi.json');
    expect(json.status).toBe(200);
    expect(json.body.info.title).toBe('OVRANTO API');
    expect(json.body.info.version).toBe('1.0.0');
    const ui = await request(app!.getHttpServer()).get('/api/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('<title>OVRANTO API | OpenAPI</title>');
  });

  it('validates actual GET /exercises/:id JSON against the exported OpenAPI schema', async () => {
    const response = await request(app!.getHttpServer()).get(`/exercises/${exerciseId}`);
    expect(response.status).toBe(200);
    expect(response.body.id).toBe(exerciseId);
    expect(response.body.muscleGroups).toHaveLength(1);
    assertValidResponse(
      response.body,
      responseSchema(document, '/exercises/{id}', 'get', 200),
      document,
    );
  });

  it('validates paginated GET /exercises JSON and its nested records', async () => {
    const response = await request(app!.getHttpServer()).get('/exercises').query({ search: name });
    expect(response.status).toBe(200);
    expect(response.body.data.some((exercise: { id: string }) => exercise.id === exerciseId)).toBe(
      true,
    );
    assertValidResponse(
      response.body,
      responseSchema(document, '/exercises', 'get', 200),
      document,
    );
  });

  it('publishes inline Zod auth requests and exact login/token responses', () => {
    const cases = [
      ['/auth/login', ['email', 'password']],
      ['/auth/register', ['email', 'password']],
      ['/auth/token', ['email', 'password']],
      ['/auth/token/refresh', ['refreshToken']],
      ['/auth/token/revoke', ['refreshToken']],
      ['/auth/password-reset/forgot', ['email']],
      ['/auth/password-reset/reset', ['token', 'password']],
      ['/auth/email/verify', ['token']],
    ] as const;

    for (const [path, fields] of cases) {
      const schema =
        document.paths?.[path]?.post?.requestBody?.content?.['application/json']?.schema;
      expect(schema?.type, `Missing Zod request object on ${path}`).toBe('object');
      expect(schema?.required?.slice().sort()).toEqual([...fields].sort());
      expect(Object.keys(schema?.properties ?? {}).sort()).toEqual([...fields].sort());
      expect(schema?.additionalProperties).toBe(false);
      for (const field of fields) {
        expect(schema?.properties?.[field]?.type).toBe('string');
      }
    }

    const loginSchema =
      document.paths?.['/auth/login']?.post?.requestBody?.content?.['application/json']?.schema;
    const refreshSchema =
      document.paths?.['/auth/token/refresh']?.post?.requestBody?.content?.['application/json']
        ?.schema;
    expect(loginSchema?.properties?.email?.format).toBe('email');
    expect(loginSchema?.properties?.password?.writeOnly).toBe(true);
    expect(refreshSchema?.properties?.refreshToken?.writeOnly).toBe(true);

    const login = responseSchema(document, '/auth/login', 'post', 200);
    expect(login.required).toEqual(['mfaRequired']);
    expect(login.properties?.mfaRequired?.type).toBe('boolean');

    for (const path of ['/auth/token', '/auth/token/refresh']) {
      const tokenPair = responseSchema(document, path, 'post', 200);
      expect(tokenPair.required).toEqual(['accessToken', 'refreshToken', 'expiresIn']);
      expect(tokenPair.properties?.accessToken?.type).toBe('string');
      expect(tokenPair.properties?.refreshToken?.type).toBe('string');
      expect(tokenPair.properties?.expiresIn?.type).toBe('integer');
      expect(tokenPair.additionalProperties).toBe(false);
    }
  });

  it('keeps all seventeen legacy Auth operation IDs, tags and success statuses independent of controller placement', () => {
    const expected = [
      ['post', '/auth/register', 'AuthController_signUp', 'Authentication', 201],
      ['post', '/auth/login', 'AuthController_signIn', 'Authentication', 200],
      ['post', '/auth/admin-login', 'AuthController_adminSignIn', 'Authentication', 200],
      [
        'post',
        '/auth/password-reset/forgot',
        'PasswordResetController_forgot',
        'PasswordReset',
        202,
      ],
      ['post', '/auth/password-reset/reset', 'PasswordResetController_reset', 'PasswordReset', 200],
      [
        'post',
        '/auth/email/verify',
        'EmailVerificationController_verifyEmail',
        'EmailVerification',
        200,
      ],
      [
        'post',
        '/auth/email/verification',
        'EmailVerificationController_resend',
        'EmailVerification',
        202,
      ],
      ['post', '/auth/token', 'TokensController_issue', 'Tokens', 200],
      ['post', '/auth/token/refresh', 'TokensController_refresh', 'Tokens', 200],
      ['post', '/auth/token/revoke', 'TokensController_revoke', 'Tokens', 204],
      ['get', '/auth/admin-session', 'SessionsController_adminSession', 'Sessions', 200],
      [
        'post',
        '/auth/admin-sessions/revoke-all',
        'SessionsController_revokeAdminSessions',
        'Sessions',
        204,
      ],
      ['post', '/auth/admin-sign-out', 'SessionsController_adminSignOut', 'Sessions', 204],
      ['get', '/auth/sessions', 'SessionsController_list', 'Sessions', 200],
      ['delete', '/auth/sessions/{id}', 'SessionsController_revoke', 'Sessions', 204],
      ['post', '/auth/sign-out', 'SessionsController_signOut', 'Sessions', 204],
      [
        'post',
        '/auth/sign-out-everywhere',
        'SessionsController_signOutEverywhere',
        'Sessions',
        204,
      ],
    ] as const;
    const actual = Object.entries(document.paths ?? {})
      .filter(([path]) => path.startsWith('/auth/'))
      .flatMap(([path, methods]) =>
        Object.entries(methods).map(([method, operation]) => ({
          method,
          path,
          id: operation.operationId,
          tags: operation.tags,
          statuses: Object.keys(operation.responses ?? {}).sort(),
        })),
      );
    expect(actual).toHaveLength(expected.length);
    expect(new Set(actual.map((operation) => operation.id)).size).toBe(expected.length);
    for (const [method, path, id, tag, status] of expected) {
      expect(actual).toContainEqual({ method, path, id, tags: [tag], statuses: [String(status)] });
    }
  });

  it('keeps all ten Exercises operation IDs, tags and success statuses independent of controller placement', () => {
    const expected = [
      ['get', '/exercises', 'ExercisesController_findMany', 200],
      ['get', '/exercises/muscle-groups', 'ExercisesController_listMuscleGroups', 200],
      ['get', '/exercises/equipment', 'ExercisesController_listEquipment', 200],
      ['get', '/exercises/{id}', 'ExercisesController_findOne', 200],
      ['post', '/exercises', 'ExercisesController_create', 201],
      ['patch', '/exercises/{id}', 'ExercisesController_update', 200],
      ['delete', '/exercises/{id}', 'ExercisesController_archive', 200],
      ['get', '/exercises/{id}/trainer-access', 'ExerciseTrainerAccessController_list', 200],
      ['post', '/exercises/{id}/trainer-access', 'ExerciseTrainerAccessController_grant', 200],
      [
        'delete',
        '/exercises/{id}/trainer-access/{trainerId}',
        'ExerciseTrainerAccessController_revoke',
        204,
      ],
    ] as const;
    const actual = Object.entries(document.paths ?? {})
      .filter(([path]) => path === '/exercises' || path.startsWith('/exercises/'))
      .flatMap(([path, methods]) =>
        Object.entries(methods).map(([method, operation]) => ({
          method,
          path,
          id: operation.operationId,
          tags: operation.tags,
          statuses: Object.keys(operation.responses ?? {}).sort(),
        })),
      );
    expect(actual).toHaveLength(expected.length);
    expect(new Set(actual.map((operation) => operation.id)).size).toBe(expected.length);
    for (const [method, path, id, status] of expected) {
      expect(actual).toContainEqual({
        method,
        path,
        id,
        tags: ['Exercises'],
        statuses: [String(status)],
      });
    }
  });

  it('publishes only Admin cookie authenticated GLOBAL mutations with narrow payloads', () => {
    for (const [path, method, id, success] of [
      ['/admin/exercises', 'post', 'AdminExercisesController_create', '201'],
      ['/admin/exercises/{id}', 'patch', 'AdminExercisesController_update', '200'],
      ['/admin/exercises/{id}', 'delete', 'AdminExercisesController_archive', '200'],
    ] as const) {
      const legacy = document.paths?.[path]?.[method];
      expect(legacy?.operationId).toBe(id);
      expect(legacy?.security).toEqual([{ adminSessionCookie: [] }]);
      expect(Object.keys(legacy?.responses ?? {}).sort()).toEqual([success, '401', '403']);
      expect(document.paths?.['/v1' + path]?.[method]).toEqual({
        ...legacy,
        operationId: id + '_v1',
      });
      if (method !== 'delete') {
        const payload = JSON.stringify(legacy?.requestBody);
        expect(payload).not.toContain('"creationScope"');
        expect(payload).not.toContain('"visibility"');
      }
    }
  });

  it.each([
    ['/exercises', 'ExercisesController_findMany'],
    ['/exercises/{id}', 'ExercisesController_findOne'],
    ['/exercises/muscle-groups', 'ExercisesController_listMuscleGroups'],
    ['/exercises/equipment', 'ExercisesController_listEquipment'],
    ['/exercises/{id}/trainer-access', 'ExerciseTrainerAccessController_list'],
    ['/users/me', 'UsersController_me'],
    ['/users/me/capabilities', 'UsersController_myCapabilities'],
    ['/users/me/preferences/workouts', 'UsersController_myWorkoutPreferences'],
    ['/auth/admin-session', 'SessionsController_adminSession'],
    ['/auth/sessions', 'SessionsController_list'],
    ['/users/me/notification-settings', 'NotificationSettingsController_get'],
    ['/admin/users', 'AdminUsersController_list'],
    ['/admin/dashboard/metrics', 'AdminDashboardMetricsController_read'],
    ['/admin/users/{userId}', 'AdminUsersController_detail'],
    ['/admin/trainer-applications', 'TrainerReviewController_findPending'],
    ['/trainer-applications/me', 'TrainerApplicationsController_findMine'],
    ['/users/me/account-deletion-request', 'AccountDeletionRequestsController_findOwn'],
    ['/trainer-athletes', 'TrainerAthletesController_findMany'],
    ['/trainer-athletes/{id}', 'TrainerAthletesController_findOne'],
    ['/trainer-dashboard/overview', 'TrainerDashboardController_overview'],
    [
      '/trainer-dashboard/clients/{relationId}/progress',
      'TrainerDashboardController_clientProgress',
    ],
  ])('documents both URI forms of %s with distinct operation IDs', (path, id) => {
    const legacy = document.paths?.[path]?.get;
    expect(legacy?.operationId).toBe(id);
    expect(document.paths?.[`/v1${path}`]?.get).toEqual({
      ...legacy,
      operationId: `${id}_v1`,
    });
  });

  it('does not publish the removed legacy root route in OpenAPI', () => {
    expect(document.paths).not.toHaveProperty('/');
  });

  it('publishes training response definitions for all four modules', () => {
    const required = [
      ['/exercises/{id}', 'get', 200],
      ['/workouts/{id}', 'get', 200],
      ['/trainer-athletes/{id}', 'get', 200],
      ['/training-programs/{programId}', 'get', 200],
    ] as const;
    for (const [path, method, status] of required) {
      responseSchema(document, path, method, status);
    }
  });
});
