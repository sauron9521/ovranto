import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, SessionService, TokenService } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';

import { AppModule } from '../../../src/app.module.js';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import type { AppEnv } from '../../../src/common/config/env.schema.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { BodyMeasurementStatisticsRepository } from '../../../src/core/body-measurements/repositories/body-measurement-statistics.repository.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Body Measurements (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  let firstId: string;
  let secondId: string;
  let firstCookie: string;
  let secondCookie: string;
  let measurementId: string;
  const password = 'StrongPassword123!';
  const suffix = randomUUID();
  const firstEmail = `body-measure-first-${suffix}@example.com`;
  const secondEmail = `body-measure-second-${suffix}@example.com`;

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    const rawCookies = res.headers['set-cookie'];
    const setCookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    const cookie = setCookies
      .map((value) => value.split(';')[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='));
    if (!cookie) throw new Error('Missing auth session cookie');
    return cookie;
  }

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Authorization rehearsal requires disposable loopback PostgreSQL');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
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
    const hash = await app.get(PasswordHasher).hash(password);
    const first = await prisma.user.create({
      data: { email: firstEmail, passwordHash: hash, role: 'ATHLETE' },
      select: { id: true },
    });
    firstId = first.id;
    const second = await prisma.user.create({
      data: { email: secondEmail, passwordHash: hash, role: 'TRAINER' },
      select: { id: true },
    });
    secondId = second.id;
    firstCookie = await login(firstEmail);
    secondCookie = await login(secondEmail);
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma) {
        const ids = [firstId, secondId].filter(Boolean);
        if (ids.length) {
          await prisma.bodyMeasurement.deleteMany({
            where: { userId: { in: ids } },
          });
          await prisma.user.deleteMany({
            where: { id: { in: ids } },
          });
        }
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it('rejects requests without authentication', async () => {
    expect((await request(app.getHttpServer()).get('/body-measurements')).status).toBe(401);
    expect(
      (await request(app.getHttpServer()).post('/body-measurements').send({ weightKg: 80 })).status,
    ).toBe(401);
  });

  it('creates a precise record without changing Profile.weightKg', async () => {
    const body = {
      weightKg: 81.25,
      bodyFatPct: 14.5,
      waistCm: 82.25,
      measuredAt: '2026-11-08T10:30:00+02:00',
      notes: '  Morning  ',
    };
    const http = request(app.getHttpServer());
    const issued = await http.post('/auth/token').send({ email: firstEmail, password }).expect(200);
    const res = await http
      .post('/v1/body-measurements')
      .set('Authorization', 'Bearer ' + String(issued.body.accessToken))
      .send(body)
      .expect('Cache-Control', 'no-store')
      .expect(201);
    expect(res.body).toMatchObject({
      weightKg: 81.25,
      bodyFatPct: 14.5,
      waistCm: 82.25,
      measuredAt: '2026-11-08T08:30:00.000Z',
      notes: 'Morning',
    });
    expect(res.body).not.toHaveProperty('userId');
    measurementId = res.body.id;
    const stored = await prisma.bodyMeasurement.findUniqueOrThrow({
      where: { id: measurementId },
    });
    expect(stored.weightKg?.toFixed(2)).toBe('81.25');
    const profile = await prisma.profile.findUnique({
      where: { userId: firstId },
    });
    expect(profile).toBeNull();
  });

  it('returns a sorted, filtered paginated history', async () => {
    const res = await request(app.getHttpServer())
      .get('/body-measurements')
      .set('Cookie', firstCookie)
      .query({ page: 1, limit: 10 });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(measurementId);
    expect(res.body.meta).toMatchObject({
      total: 1,
      skip: 0,
      take: 10,
      totalPages: 1,
    });

    const filtered = await request(app.getHttpServer())
      .get('/body-measurements')
      .set('Cookie', firstCookie)
      .query({
        from: '2026-11-09T00:00:00Z',
        to: '2026-11-10T00:00:00Z',
      });
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toEqual([]);
  });

  it('keeps all measurements private to the authenticated user', async () => {
    const list = await request(app.getHttpServer())
      .get('/body-measurements')
      .set('Cookie', secondCookie);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([]);

    const get = await request(app.getHttpServer())
      .get(`/body-measurements/${measurementId}`)
      .set('Cookie', secondCookie);
    const patch = await request(app.getHttpServer())
      .patch(`/body-measurements/${measurementId}`)
      .set('Cookie', secondCookie)
      .send({ weightKg: 72 });
    const remove = await request(app.getHttpServer())
      .delete(`/body-measurements/${measurementId}`)
      .set('Cookie', secondCookie);

    expect(get.status).toBe(404);
    expect(patch.status).toBe(404);
    expect(remove.status).toBe(404);
  });

  it('denies foreign bearer mutations without revealing existence or changing the row', async () => {
    const http = request(app.getHttpServer());
    const issued = await http
      .post('/auth/token')
      .send({ email: secondEmail, password })
      .expect(200);
    const bearer = 'Bearer ' + String(issued.body.accessToken);
    const before = await prisma.bodyMeasurement.findUniqueOrThrow({ where: { id: measurementId } });
    const ids = [measurementId, randomUUID()];
    for (const base of ['/body-measurements', '/v1/body-measurements']) {
      for (const id of ids) {
        const path = base + '/' + id;
        await http.get(path).set('Authorization', bearer).expect(404);
        await http.patch(path).set('Authorization', bearer).send({ weightKg: 72 }).expect(404);
        await http.delete(path).set('Authorization', bearer).expect(404);
      }
    }
    expect(
      (await http.get('/body-measurements').set('Authorization', bearer).expect(200)).body.data,
    ).toEqual([]);
    expect(
      await prisma.bodyMeasurement.findUniqueOrThrow({ where: { id: measurementId } }),
    ).toEqual(before);
    await http
      .get('/body-measurements/' + measurementId)
      .set('Cookie', firstCookie)
      .expect(200);
  });

  it('serves the same versioned measurement reads to the owner using a cookie or bearer token', async () => {
    const http = request(app.getHttpServer());
    const issued = await http.post('/auth/token').send({ email: firstEmail, password }).expect(200);
    const ownerBearer = 'Bearer ' + String(issued.body.accessToken);
    for (const path of [
      '/body-measurements?page=1&limit=10',
      '/body-measurements/statistics?metric=weightKg&range=30d',
      '/body-measurements/' + measurementId,
    ]) {
      const legacy = await http.get(path).set('Cookie', firstCookie).expect(200);
      await http.get('/v1' + path).expect(401);
      const session = await http
        .get('/v1' + path)
        .set('Cookie', firstCookie)
        .expect(200);
      const bearer = await http
        .get('/v1' + path)
        .set('Authorization', ownerBearer)
        .expect(200);
      const { asOf: _legacyAsOf, ...expected } = legacy.body;
      for (const versioned of [session, bearer]) {
        const { asOf, ...actual } = versioned.body;
        expect(actual).toEqual(expected);
        if (legacy.body.asOf !== undefined) expect(asOf).toEqual(expect.any(String));
      }
    }
  });

  it('retains owner isolation for versioned reads', async () => {
    const http = request(app.getHttpServer());
    const detailPath = '/v1/body-measurements/' + measurementId;
    const foreign = await http.get(detailPath).set('Cookie', secondCookie).expect(404);
    const absent = await http
      .get('/v1/body-measurements/' + randomUUID())
      .set('Cookie', secondCookie)
      .expect(404);
    expect(absent.body).toMatchObject({ code: foreign.body.code, message: foreign.body.message });
    expect(
      (await http.get('/v1/body-measurements').set('Cookie', secondCookie).expect(200)).body.data,
    ).toEqual([]);
    expect(
      (
        await http
          .get('/v1/body-measurements/statistics?metric=weightKg')
          .set('Cookie', secondCookie)
          .expect(200)
      ).body.series,
    ).toEqual([]);

    await http
      .get('/v1/body-measurements/statistics?metric=unknown')
      .set('Cookie', firstCookie)
      .expect(400);
    await http.get('/v2/body-measurements').set('Cookie', firstCookie).expect(404);
    await http.get(detailPath).set('Cookie', firstCookie).expect(200);
  });

  it('enforces authentication and origin checks for both write URI forms', async () => {
    const http = request(app.getHttpServer());
    const base = '/body-measurements';
    const detail = base + '/' + measurementId;
    for (const [method, path, body] of [
      ['post', base, { weightKg: 90 }],
      ['patch', detail, { weightKg: 90 }],
      ['delete', detail, {}],
    ] as const) {
      for (const uri of [path, '/v1' + path]) {
        await http[method](uri).send(body).expect('Cache-Control', 'no-store').expect(401);
        await http[method](uri)
          .set('Cookie', firstCookie)
          .set('Origin', 'https://untrusted.example.test')
          .send(body)
          .expect(401);
      }
      await http[method]('/v2' + path)
        .set('Cookie', firstCookie)
        .send(body)
        .expect(404);
    }
  });

  it('supports partial update and prevents clearing the final metric', async () => {
    const update = await request(app.getHttpServer())
      .patch(`/v1/body-measurements/${measurementId}`)
      .set('Cookie', firstCookie)
      .send({ weightKg: 81.75, waistCm: null });
    expect(update.status).toBe(200);
    expect(update.body).toMatchObject({
      weightKg: 81.75,
      waistCm: null,
      bodyFatPct: 14.5,
    });

    const single = await request(app.getHttpServer())
      .post('/body-measurements')
      .set('Cookie', firstCookie)
      .send({ chestCm: 105 });
    expect(single.status).toBe(201);

    const invalid = await request(app.getHttpServer())
      .patch(`/body-measurements/${single.body.id}`)
      .set('Cookie', firstCookie)
      .send({ chestCm: null });
    expect(invalid.status).toBe(400);
  });

  it('keeps at least one metric when partial updates across URI forms race', async () => {
    const http = request(app.getHttpServer());
    const created = await http
      .post('/body-measurements')
      .set('Cookie', firstCookie)
      .send({ weightKg: 81.75, waistCm: 82.25 })
      .expect(201);
    const path = '/body-measurements/' + String(created.body.id);
    const versioned = '/v1' + path;
    try {
      const results = await Promise.all([
        http.patch(path).set('Cookie', firstCookie).send({ weightKg: null }),
        http.patch(versioned).set('Cookie', firstCookie).send({ waistCm: null }),
      ]);
      expect(results.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 400]);
      const winner = results.find(({ status }) => status === 200)!;
      expect([
        { weightKg: null, waistCm: 82.25 },
        { weightKg: 81.75, waistCm: null },
      ]).toContainEqual({ weightKg: winner.body.weightKg, waistCm: winner.body.waistCm });
      await http.get(path).set('Cookie', firstCookie).expect(200, winner.body);
      await http.get(versioned).set('Cookie', firstCookie).expect(200, winner.body);
    } finally {
      await http.delete(versioned).set('Cookie', firstCookie).expect(204);
    }
  });

  it('rejects invalid, empty and future-dated records', async () => {
    for (const body of [
      {},
      { notes: 'Only notes' },
      { weightKg: 80.555 },
      { weightKg: 0 },
      { weightKg: 601 },
      { weightKg: 80, userId: secondId },
      { weightKg: 80, measuredAt: '2099-01-01T00:00:00Z' },
    ]) {
      for (const path of ['/body-measurements', '/v1/body-measurements']) {
        await request(app.getHttpServer())
          .post(path)
          .set('Cookie', firstCookie)
          .send(body)
          .expect(400);
      }
    }
  });

  it('deletes an owned record once when both URI forms race', async () => {
    const http = request(app.getHttpServer());
    const path = `/body-measurements/${measurementId}`;
    const paths = [path, '/v1' + path];
    const responses = await Promise.all(
      paths.map((uri) =>
        http.delete(uri).set('Cookie', firstCookie).expect('Cache-Control', 'no-store'),
      ),
    );
    expect(responses.map(({ status }) => status).sort((a, b) => a - b)).toEqual([204, 404]);
    expect(responses.find(({ status }) => status === 204)?.text).toBe('');
    for (const uri of paths) {
      await http.get(uri).set('Cookie', firstCookie).expect(404);
    }
    expect(await prisma.bodyMeasurement.findUnique({ where: { id: measurementId } })).toBeNull();
  });
  it('returns accurate private statistics and daily chart values', async () => {
    const stamp = (daysAgo: number, minutes = 0) =>
      new Date(Date.now() - daysAgo * 86_400_000 - minutes * 60_000);
    const fixtureNotes = 'statistics fixture';
    const fixture = [
      [100, 78.0],
      [45, 79.0],
      [10, 80.5],
      [2, 81.0],
      [1, 81.25],
    ] as const;

    try {
      for (const [days, weight] of fixture) {
        await prisma.bodyMeasurement.create({
          data: {
            userId: firstId,
            weightKg: weight,
            measuredAt: stamp(days),
            notes: fixtureNotes,
          },
        });
      }

      const unauthorized = await request(app.getHttpServer()).get('/body-measurements/statistics');
      expect(unauthorized.status).toBe(401);

      const foreign = await request(app.getHttpServer())
        .get('/body-measurements/statistics')
        .set('Cookie', secondCookie)
        .query({ metric: 'weightKg', range: '30d' });
      expect(foreign.status).toBe(200);
      expect(foreign.body.first).toBeNull();
      expect(foreign.body.latest).toBeNull();
      expect(foreign.body.series).toEqual([]);

      const res = await request(app.getHttpServer())
        .get('/body-measurements/statistics')
        .set('Cookie', firstCookie)
        .query({ metric: 'weightKg', range: '30d' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        metric: 'weightKg',
        unit: 'kg',
        range: '30d',
        first: { value: 78 },
        latest: { value: 81.25 },
        overall: { delta: 3.25, percentChange: 4.17 },
        changes: {
          '7d': {
            baseline: { value: 80.5 },
            delta: 0.75,
            percentChange: 0.93,
          },
          '30d': {
            baseline: { value: 79 },
            delta: 2.25,
            percentChange: 2.85,
          },
          '90d': {
            baseline: { value: 78 },
            delta: 3.25,
            percentChange: 4.17,
          },
        },
      });
      expect(res.body.series).toHaveLength(3);
      expect(res.body.series.map((item: { value: number }) => item.value)).toEqual([
        80.5, 81, 81.25,
      ]);

      for (const query of [{ metric: 'passwordHash' }, { range: '365d' }, { userId: secondId }]) {
        expect(
          (
            await request(app.getHttpServer())
              .get('/body-measurements/statistics')
              .set('Cookie', firstCookie)
              .query(query)
          ).status,
        ).toBe(400);
      }

      // The chart does not modify manually managed profile weight.
      const profile = await prisma.profile.findUnique({
        where: { userId: firstId },
        select: { weightKg: true },
      });
      expect(profile).toBeNull();
    } finally {
      await prisma.bodyMeasurement.deleteMany({
        where: { userId: firstId, notes: fixtureNotes },
      });
    }
  });

  it('preserves a legacy TRAINER account’s access to its own measurements and statistics', async () => {
    const http = request(app.getHttpServer());
    const created = await http
      .post('/v1/body-measurements')
      .set('Cookie', secondCookie)
      .send({ weightKg: 73.25, notes: 'Legacy trainer owner regression' })
      .expect(201);
    const id = created.body.id as string;
    try {
      await http.get(`/body-measurements/${id}`).set('Cookie', secondCookie).expect(200);
      const updated = await http
        .patch(`/v1/body-measurements/${id}`)
        .set('Cookie', secondCookie)
        .send({ weightKg: 74.25 })
        .expect(200);
      expect(updated.body.weightKg).toBe(74.25);
      const statistics = await http
        .get('/body-measurements/statistics')
        .set('Cookie', secondCookie)
        .query({ metric: 'weightKg', range: '7d' })
        .expect(200);
      expect(statistics.body.latest).toMatchObject({ id, value: 74.25 });
      await http.get(`/body-measurements/${id}`).set('Cookie', firstCookie).expect(404);
    } finally {
      await http.delete(`/v1/body-measurements/${id}`).set('Cookie', secondCookie).expect(204);
    }
  });

  it('preserves authenticated owner-only access without deriving administrative authority', async () => {
    const http = request(app.getHttpServer());
    const sessions = app.get(SessionService);
    const tokens = app.get(TokenService);
    const adminSessions = app.get(AdminCookieAuthService).sessions;
    const legacyOwner = await prisma.user.create({
      data: {
        email: 'measurement-owner-' + randomUUID() + '@example.test',
        passwordHash: 'fixture-only',
        role: 'ADMIN',
      },
      select: { id: true },
    });
    const foreign = await prisma.bodyMeasurement.create({
      data: { userId: firstId, weightKg: 79, notes: 'Foreign owner fixture' },
    });
    try {
      // The legacy ordinary providers authenticate active accounts without
      // a role filter here. This fixture has no confirmed MFA, and exercises
      // only its own records; it must never gain administrative access.
      const ordinary = (await sessions.create(legacyOwner.id)).cookie.split(';')[0]!;
      const bearer = 'Bearer ' + (await tokens.issue(legacyOwner.id)).accessToken;
      const dedicated = (
        await adminSessions.create(legacyOwner.id, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!;
      for (const base of ['/body-measurements', '/v1/body-measurements']) {
        const foreignPath = base + '/' + foreign.id;
        for (const [method, path, body] of [
          ['get', base, undefined],
          ['get', base + '/statistics?metric=weightKg', undefined],
          ['get', foreignPath, undefined],
          ['post', base, { weightKg: 80 }],
          ['patch', foreignPath, { weightKg: 81 }],
          ['delete', foreignPath, undefined],
        ] as const) {
          const call = () => {
            const req = http[method](path);
            return body ? req.send(body) : req;
          };
          await call().expect(401);
          await call().set('Cookie', dedicated).expect(401);
        }
        for (const [header, credential] of [
          ['Cookie', ordinary],
          ['Authorization', bearer],
        ] as const) {
          await http.get(foreignPath).set(header, credential).expect(404);
          await http.patch(foreignPath).set(header, credential).send({ weightKg: 81 }).expect(404);
          await http.delete(foreignPath).set(header, credential).expect(404);
          await http
            .get(base + '/not-a-uuid')
            .set(header, credential)
            .expect(400);
          await http
            .post(base)
            .set(header, credential)
            .send({ weightKg: 80, userId: firstId })
            .expect(400);
          expect((await http.get(base).set(header, credential).expect(200)).body.data).toEqual([]);
          expect(
            (
              await http
                .get(base + '/statistics?metric=weightKg')
                .set(header, credential)
                .expect(200)
            ).body.series,
          ).toEqual([]);
          const created = await http
            .post(base)
            .set(header, credential)
            .send({ weightKg: 80 })
            .expect(201);
          const id = created.body.id as string;
          const path = base + '/' + id;
          const persisted = await prisma.bodyMeasurement.findUniqueOrThrow({ where: { id } });
          expect(persisted.userId).toBe(legacyOwner.id);
          await http
            .get(path)
            .set(header, credential)
            .expect(200)
            .expect('Cache-Control', 'no-store');
          expect((await http.get(base).set(header, credential).expect(200)).body.data).toHaveLength(
            1,
          );
          await http.patch(path).set(header, credential).send({ weightKg: 81 }).expect(200);
          expect(
            (
              await http
                .get(base + '/statistics?metric=weightKg')
                .set(header, credential)
                .expect(200)
            ).body.latest,
          ).toMatchObject({ id, value: 81 });
          await http.delete(path).set(header, credential).expect(204);
        }
      }
      expect(await prisma.bodyMeasurement.findUniqueOrThrow({ where: { id: foreign.id } })).toEqual(
        foreign,
      );
    } finally {
      await prisma.bodyMeasurement.deleteMany({
        where: { OR: [{ userId: legacyOwner.id }, { id: foreign.id }] },
      });
      await adminSessions.revokeAll(legacyOwner.id);
      await sessions.revokeAll(legacyOwner.id);
      await tokens.revokeAll(legacyOwner.id);
      await prisma.user.deleteMany({ where: { id: legacyOwner.id } });
    }
  }, 20_000);

  it('uses exact UTC calendar-day bounds and the existing time-range index', async () => {
    // March 29 is a DST transition in Europe/Kyiv. UTC calendar days
    // must remain stable regardless of API/database host timezone.
    const asOf = new Date('2026-03-30T00:30:00.000Z');
    const notes = 'utc-statistics-boundary-fixture';
    const fixtures = [
      ['2026-03-23T23:59:59.999Z', 79.0], // before first UTC day
      ['2026-03-24T00:00:00.000Z', 80.0], // exact inclusive boundary
      ['2026-03-24T23:59:00.000Z', 80.5], // most recent for that UTC day
      ['2026-03-29T23:59:00.000Z', 82.0],
      ['2026-03-30T00:15:00.000Z', 83.0],
      ['2026-03-30T00:31:00.000Z', 84.0], // after the asOf snapshot cutoff
    ] as const;

    const config = app.get<ConfigService<AppEnv, true>>(ConfigService);
    const databaseUrl = new URL(config.getOrThrow('DATABASE_URL'));
    databaseUrl.searchParams.set('options', '-c timezone=Europe/Kyiv -c statement_timeout=30s');
    const prismaWithKyivDefault = new PrismaService(
      new ConfigService<AppEnv, true>({ DATABASE_URL: databaseUrl.toString() }),
    );

    try {
      await prismaWithKyivDefault.bodyMeasurement.createMany({
        data: fixtures.map(([timestamp, weightKg]) => ({
          userId: firstId,
          measuredAt: new Date(timestamp),
          weightKg,
          notes,
        })),
      });

      const repository = new BodyMeasurementStatisticsRepository(prismaWithKyivDefault);
      const result = await repository.readStatistics(firstId, 'weightKg', asOf, 7);

      expect(result.first?.weightKg?.toNumber()).toBe(79);
      expect(result.latest?.weightKg?.toNumber()).toBe(83);
      expect(
        result.series.map((item) => ({
          at: item.measuredAt.toISOString(),
          weight: Number(item.value),
        })),
      ).toEqual([
        { at: '2026-03-24T23:59:00.000Z', weight: 80.5 },
        { at: '2026-03-29T23:59:00.000Z', weight: 82 },
        { at: '2026-03-30T00:15:00.000Z', weight: 83 },
      ]);

      // With a tiny test fixture PostgreSQL may prefer a sequential scan.
      // Disabling it inside this transaction checks that the existing
      // (user_id, measured_at DESC, id DESC) index supports the access path.
      const plan = await prismaWithKyivDefault.$transaction(async (tx) => {
        const [settings] = await tx.$queryRaw<
          Array<{ timeZone: string; statementTimeout: string }>
        >`
          SELECT current_setting('TimeZone') AS "timeZone",
            current_setting('statement_timeout') AS "statementTimeout"
        `;
        expect(settings).toEqual({ timeZone: 'UTC', statementTimeout: '30s' });

        await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
        return tx.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
          EXPLAIN
          SELECT "id", "measured_at", "weight_kg"
          FROM "body_measurements"
          WHERE "user_id" = ${firstId}
            AND "measured_at" >= ${new Date('2026-03-24T00:00:00.000Z')}
            AND "measured_at" <= ${asOf}
            AND "weight_kg" IS NOT NULL
          ORDER BY "measured_at" DESC, "id" DESC
        `;
      });
      expect(
        plan.some((row) =>
          row['QUERY PLAN'].includes('body_measurements_user_id_measured_at_id_idx'),
        ),
      ).toBe(true);
    } finally {
      await prismaWithKyivDefault.$disconnect();
      await prisma.bodyMeasurement.deleteMany({
        where: { userId: firstId, notes },
      });
    }
  });
});
