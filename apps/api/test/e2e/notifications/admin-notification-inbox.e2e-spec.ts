import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { PasswordHasher } from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Admin notification inbox (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  const operatorId = randomUUID();
  const secondOperator = randomUUID();
  const allowlist = operatorId + ',' + secondOperator;
  const priorAllowlist = process.env.SUPERADMIN_USER_IDS;
  const password = 'StrongPassword123!';
  const users: string[] = [];
  const cookies: Record<string, string> = {};
  let pendingId: string;
  let dispatcher: OutboxDispatchRepository;
  let config: ConfigService;

  async function createUser(
    key: string,
    role: 'ATHLETE' | 'TRAINER' | 'ADMIN',
    userId = randomUUID(),
  ) {
    const email = `trainer-review-${key}-${randomUUID()}@example.test`;
    const hasher = app.get(PasswordHasher);
    const user = await prisma.user.create({
      data: {
        id: userId,
        email,
        passwordHash: await hasher.hash(password),
        role,
        emailVerified: true,
      },
      select: { id: true },
    });
    users.push(user.id);

    const login = await request(app.getHttpServer())
      .post(role === 'ADMIN' ? '/auth/admin-login' : '/auth/login')
      .send({ email, password });
    expect(login.status).toBe(200);
    const setCookies = login.headers['set-cookie'];
    const values = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    const cookie = values
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith(role === 'ADMIN' ? '__Host-admin-sid=' : '__Host-sid='));
    if (!cookie) throw new Error('No test session cookie');
    cookies[key] = cookie;
    return user;
  }

  const asUser = (key: string) => cookies[key] ?? '';
  const path = '/admin/notifications';
  const v1Path = '/v1' + path;
  const get = (key = 'operator', url = path) =>
    request(app.getHttpServer()).get(url).set('Cookie', asUser(key));
  const mark = (id: string, key = 'operator', base = path) =>
    request(app.getHttpServer())
      .patch(base + '/' + id + '/read')
      .set('Cookie', asUser(key));
  const markAll = (key = 'operator', base = path) =>
    request(app.getHttpServer())
      .post(base + '/read-all')
      .set('Cookie', asUser(key));

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Admin authorization rehearsal requires disposable loopback PostgreSQL');
    process.env.SUPERADMIN_USER_IDS = allowlist;
    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    enableUriVersioning(app);
    await app.init();
    prisma = app.get(PrismaService);

    await createUser('operator', 'ADMIN', operatorId);
    await createUser('second', 'ADMIN', secondOperator);
    await createUser('plain-admin', 'ADMIN');
    await createUser('athlete', 'ATHLETE');
    await createUser('other', 'ATHLETE');
    dispatcher = app.get(OutboxDispatchRepository);
    config = app.get(ConfigService);

    const apply = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('athlete'))
      .send({ applicantNote: 'I am a qualified strength coach with multiple certifications.' });
    expect(apply.status).toBe(201);
    pendingId = apply.body.id as string;
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && users.length) {
        await prisma.outboxEvent.deleteMany({
          where: {
            actorUserId: operatorId,
            type: { in: ['trainer.application.reviewed', 'trainer.application.revoked'] },
          },
        });
        await prisma.notification.deleteMany({ where: { recipientId: { in: users } } });
        await prisma.outboxEvent.deleteMany({ where: { actorUserId: { in: users } } });
        await prisma.trainerApplication.deleteMany({ where: { userId: { in: users } } });
        await prisma.trainerProfile.deleteMany({ where: { userId: { in: users } } });
        await prisma.user.deleteMany({ where: { id: { in: users } } });
      }
    } finally {
      await app?.close();
      if (priorAllowlist === undefined) delete process.env.SUPERADMIN_USER_IDS;
      else process.env.SUPERADMIN_USER_IDS = priorAllowlist;
    }
  }, 20_000);

  const key = (id: string) => 'trainer-application:' + id + ':admin.trainer.review.required:v1';

  async function dispatch(id: string, expected = 'processed') {
    const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { eventKey: key(id) } });
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { availableAt: new Date('1997-01-01T00:00:00.000Z') },
    });
    const claim = await dispatcher.claim();
    expect(claim?.id).toBe(event.id);
    expect(await dispatcher.process(claim!)).toBe(expected);
    return event;
  }

  it('publishes once on submission and fans out only to current allowlisted operators', async () => {
    const duplicate = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('athlete'))
      .send({ applicantNote: 'Duplicate application with different text.' });
    expect(duplicate.status).toBe(409);
    const event = await dispatch(pendingId);
    expect(event.payload).toEqual({ aggregate: { kind: 'TrainerApplication', id: pendingId } });
    const rows = await prisma.notification.findMany({
      where: { eventId: event.id },
      orderBy: { recipientId: 'asc' },
    });
    expect(rows.map((row) => row.recipientId).sort()).toEqual([operatorId, secondOperator].sort());
    expect(rows.every((row) => row.scope === 'ADMIN' && row.category === 'ACCOUNT')).toBe(true);
    const own = rows.find((row) => row.recipientId === operatorId)!;
    const other = rows.find((row) => row.recipientId === secondOperator)!;
    const projection = {
      id: own.id,
      type: 'admin.trainer.review.required',
      category: 'ACCOUNT',
      templateKey: 'admin.trainer.review.required',
      createdAt: own.createdAt.toISOString(),
      readAt: null,
    };
    expect((await get().expect(200)).body).toEqual({ data: [projection], nextCursor: null });
    expect((await get('operator', path + '/unread-count').expect(200)).body).toEqual({ count: 1 });
    // An ACTIVE console-only membership cannot use the legacy allowlist to read
    // or mark the existing notification, including the bulk mutation.
    await prisma.adminMembership.create({
      data: {
        userId: operatorId,
        status: 'ACTIVE',
        role: 'ADMIN',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: secondOperator,
      },
    });
    try {
      for (const uri of [path, v1Path]) {
        await get('operator', uri).expect(403);
        await get('operator', uri + '/unread-count').expect(403);
        await get('operator', uri + '/' + own.id).expect(403);
        await mark(own.id, 'operator', uri).expect(403);
        await markAll('operator', uri).expect(403);
      }
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: own.id } })).toEqual(own);
    } finally {
      await prisma.adminMembership.deleteMany({ where: { userId: operatorId } });
    }
    await get('operator', path + '/' + other.id).expect(404);
    await get('second', path + '/' + own.id).expect(404);
    for (const [route, payload] of [
      [path, { data: [projection], nextCursor: null }],
      [path + '/unread-count', { count: 1 }],
      [path + '/' + own.id, projection],
    ] as const) {
      const v1 = '/v1' + route;
      await get('operator', v1).expect('Cache-Control', 'no-store').expect(200, payload);
      await request(app.getHttpServer()).get(v1).expect(401);
      await get('athlete', v1).expect(401);
      for (const uri of [route, v1]) {
        const denied = await get('plain-admin', uri).expect(403);
        expect(denied.body).toMatchObject({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Insufficient administrative permissions',
        });
        expect(denied.headers['cache-control']).toContain('no-store');
        expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
        await get('plain-admin', uri).set('x-inbox-owner', operatorId).expect(409);
        await get('plain-admin', uri).query({ scope: 'USER' }).expect(400);
      }
      await get('operator', v1).set('x-inbox-owner', secondOperator).expect(409);
    }
    await get('operator', '/v1' + path + '/' + other.id).expect(404);

    // A stale browser owner must never read or mutate the new authenticated owner.
    for (const url of [path, path + '/unread-count', path + '/' + other.id])
      await get('second', url).set('x-inbox-owner', operatorId).expect(409);
    for (const uri of [path, v1Path]) {
      await mark(other.id, 'operator', uri).expect(404);
      await mark(other.id, 'second', uri).set('x-inbox-owner', operatorId).expect(409);
      await markAll('second', uri).set('x-inbox-owner', operatorId).expect(409);
      for (const operation of [mark(own.id, 'plain-admin', uri), markAll('plain-admin', uri)]) {
        const denied = await operation.expect(403);
        expect(denied.body).toMatchObject({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Insufficient administrative permissions',
        });
        expect(denied.headers['cache-control']).toContain('no-store');
        expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
      }
      await mark(own.id, 'plain-admin', uri).set('x-inbox-owner', operatorId).expect(409);
      await markAll('plain-admin', uri).set('x-inbox-owner', operatorId).expect(409);
      await mark('bad-id', 'plain-admin', uri).expect(400);
      await markAll('plain-admin', uri).query({ scope: 'USER' }).expect(400);
      await request(app.getHttpServer())
        .patch(uri + '/' + own.id + '/read')
        .expect(401);
      await request(app.getHttpServer())
        .post(uri + '/read-all')
        .expect(401);
    }
    expect(
      await prisma.notification.findUniqueOrThrow({
        where: { id: own.id },
        select: { readAt: true },
      }),
    ).toEqual({ readAt: null });
    expect(
      await prisma.notification.findUniqueOrThrow({
        where: { id: other.id },
        select: { readAt: true },
      }),
    ).toEqual({ readAt: null });
    expect(
      (
        await get('second', path + '/unread-count')
          .set('x-inbox-owner', secondOperator)
          .expect(200)
      ).body,
    ).toEqual({ count: 1 });
    await get('athlete', path).set('x-inbox-owner', operatorId).expect(401);
    const [legacy, versioned] = await Promise.all([
      mark(own.id).expect(200),
      mark(own.id, 'operator', v1Path).expect('Cache-Control', 'no-store').expect(200),
    ]);
    const read = legacy.body;
    expect(read).toEqual({ ...projection, readAt: expect.any(String) });
    expect(versioned.body).toEqual(read);
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { status: 'PENDING', processedAt: null },
    });
    await dispatch(pendingId);
    expect(await prisma.notification.count({ where: { eventId: event.id } })).toBe(2);
    expect((await get('operator', path + '/' + own.id).expect(200)).body).toEqual(read);
    expect((await get('second', path + '/unread-count').expect(200)).body).toEqual({ count: 1 });
    await markAll('second', v1Path).expect('Cache-Control', 'no-store').expect(204);
    const readBySecond = (await get('second', v1Path + '/' + other.id).expect(200)).body;
    expect(readBySecond.readAt).toEqual(expect.any(String));
    await markAll('second').expect(204);
    await get('second', path + '/' + other.id).expect(200, readBySecond);
    expect((await get('second', path + '/unread-count').expect(200)).body).toEqual({ count: 0 });
    expect((await get('athlete', '/notifications').expect(200)).body.data).toEqual([]);
  });

  it('rejects ordinary sessions, unlisted admins, foreign origins and caller-selected scope', async () => {
    for (const [principal, status] of [
      ['athlete', 401],
      ['plain-admin', 403],
    ] as const) {
      await get(principal).expect(status);
      for (const uri of [path, v1Path]) {
        await mark(randomUUID(), principal, uri).expect(status);
        await markAll(principal, uri).expect(status);
      }
    }
    const anonymous = await request(app.getHttpServer()).get(path).expect(401);
    expect(anonymous.headers['cache-control']).toContain('no-store');
    await get('operator', path + '?scope=USER').expect(400);
    await get('operator', path + '?category=ACCOUNT').expect(400);
    await get('operator').set('Origin', 'https://foreign.example.test').expect(403);
    for (const uri of [path, v1Path]) {
      await mark('bad-id', 'operator', uri).expect(400);
      await markAll('operator', uri).query({ scope: 'USER' }).expect(400);
      await mark(randomUUID(), 'operator', uri)
        .set('Origin', 'https://foreign.example.test')
        .expect(401);
      await markAll('operator', uri).set('Origin', 'https://foreign.example.test').expect(401);
    }
    await mark(randomUUID(), 'operator', '/v2' + path).expect(404);
    await markAll('operator', '/v2' + path).expect(404);
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: operator.email, password })
      .expect(200);
    const raw = login.headers['set-cookie'];
    const ordinary = (Array.isArray(raw) ? raw : [raw])
      .map((v) => v?.split(';', 1)[0])
      .find((v) => v?.startsWith('__Host-sid='));
    expect(ordinary).toBeTruthy();
    await request(app.getHttpServer()).get(path).set('Cookie', ordinary!).expect(401);
    await request(app.getHttpServer())
      .get('/v1' + path)
      .set('Cookie', ordinary!)
      .expect(401);
  });

  it('rechecks current permission for all operations and hides a decided application', async () => {
    const row = await prisma.notification.findFirstOrThrow({
      where: { recipientId: operatorId, trainerApplicationId: pendingId, scope: 'ADMIN' },
    });
    config.set('SUPERADMIN_USER_IDS', secondOperator);
    try {
      for (const uri of [path, v1Path]) {
        for (const endpoint of [uri, uri + '/unread-count', uri + '/' + row.id]) {
          await get('operator', endpoint).expect(403);
          await get('operator', endpoint).set('x-inbox-owner', secondOperator).expect(409);
        }
        await get('operator', uri + '/bad-id').expect(400);
      }
      for (const uri of [path, v1Path]) {
        await mark(row.id, 'operator', uri).expect(403);
        await markAll('operator', uri).expect(403);
        await mark(row.id, 'operator', uri).set('x-inbox-owner', secondOperator).expect(409);
        await markAll('operator', uri).set('x-inbox-owner', secondOperator).expect(409);
        await mark('bad-id', 'operator', uri).expect(400);
        await markAll('operator', uri).query({ scope: 'USER' }).expect(400);
      }
    } finally {
      config.set('SUPERADMIN_USER_IDS', allowlist);
    }
    await prisma.user.update({ where: { id: secondOperator }, data: { role: 'ATHLETE' } });
    try {
      await get('second').expect(403);
      for (const uri of [path, v1Path]) {
        await mark(row.id, 'second', uri).expect(403);
        await markAll('second', uri).expect(403);
      }
    } finally {
      await prisma.user.update({ where: { id: secondOperator }, data: { role: 'ADMIN' } });
    }
    await request(app.getHttpServer())
      .post('/admin/trainer-applications/' + pendingId + '/reject')
      .set('Cookie', asUser('operator'))
      .send({ reason: 'Private moderator reason' })
      .expect(200);
    expect((await get().expect(200)).body.data).toEqual([]);
    await get('operator', path + '/' + row.id).expect(404);
    await request(app.getHttpServer())
      .patch(path + '/' + row.id + '/read')
      .set('Cookie', asUser('operator'))
      .expect(404);
    expect((await get('operator', path + '/unread-count').expect(200)).body).toEqual({ count: 0 });
  });

  it('does not fan out a stale review request or to an invalid allowlist', async () => {
    const apply = async () => {
      const response = await request(app.getHttpServer())
        .post('/trainer-applications')
        .set('Cookie', asUser('athlete'))
        .send({ applicantNote: 'Resubmitting with additional credentials for review.' })
        .expect(201);
      return response.body.id as string;
    };
    const stale = await apply();
    await request(app.getHttpServer())
      .post('/admin/trainer-applications/' + stale + '/reject')
      .set('Cookie', asUser('operator'))
      .send({ reason: 'Decision before dispatch' })
      .expect(200);
    const event = await dispatch(stale, 'skipped');
    expect(await prisma.notification.count({ where: { eventId: event.id } })).toBe(0);
    const next = await apply();
    config.set('SUPERADMIN_USER_IDS', 'malformed');
    try {
      const invalid = await dispatch(next, 'skipped');
      expect(await prisma.notification.count({ where: { eventId: invalid.id } })).toBe(0);
      await get().expect(403);
    } finally {
      config.set('SUPERADMIN_USER_IDS', allowlist);
    }
  });
  it('intersects fanout with persisted permission under the existing User locks, including replay', async () => {
    const applicant = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('other'))
      .send({ applicantNote: 'Synthetic membership fanout fixture' })
      .expect(201);
    const id = applicant.body.id as string;
    const source = await prisma.trainerApplication.findUniqueOrThrow({ where: { id } });
    const unlisted = await createUser('br50-unlisted', 'ADMIN');
    const grantData = {
      status: 'ACTIVE' as const,
      origin: 'EXPLICIT_ASSIGNMENT' as const,
      grantedAt: new Date(),
      grantedById: source.userId,
    };
    const memberIds = [operatorId, secondOperator, unlisted.id];
    await prisma.adminMembership.createMany({
      data: [
        { ...grantData, userId: operatorId, role: 'SUPER_ADMIN' },
        { ...grantData, userId: secondOperator, role: 'MODERATOR' },
        { ...grantData, userId: unlisted.id, role: 'SUPER_ADMIN' },
      ],
    });
    const absentCandidate = randomUUID();
    users.push(absentCandidate);
    config.set('SUPERADMIN_USER_IDS', allowlist + ',' + absentCandidate);
    let pending: Promise<unknown> | undefined;
    try {
      let blocked = false;
      await prisma.$transaction(
        async (tx) => {
          const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
          SELECT pg_backend_pid() AS pid FROM "users" WHERE "id" = ${operatorId} FOR UPDATE
        `;
          await tx.adminMembership.update({
            where: { userId: operatorId },
            data: { role: 'ADMIN' },
          });
          pending = dispatch(id, 'skipped').then(
            (value) => value,
            (error) => error,
          );
          for (let i = 0; i < 100; i++) {
            const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
            SELECT EXISTS(SELECT 1 FROM pg_stat_activity a
              WHERE a.datname=current_database() AND ${holder!.pid}=ANY(pg_blocking_pids(a.pid))) AS blocked
          `;
            if (state?.blocked) {
              blocked = true;
              break;
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 25));
          }
          // This configured UUID was missing when the worker acquired its
          // locking statement snapshot. It must not be added by the later read.
          await tx.user.create({
            data: {
              id: absentCandidate,
              email: `br50-late-operator-${absentCandidate}@example.test`,
              passwordHash: 'fixture-only',
              role: 'ADMIN',
            },
          });
        },
        { timeout: 15_000 },
      );
      expect(blocked).toBe(true);
      const completed = await pending;
      const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { eventKey: key(id) } });
      expect(completed).toMatchObject({ id: event.id });
      expect(event.lastErrorCode).toBe('RECIPIENT_INELIGIBLE');
      expect(await prisma.notification.count({ where: { eventId: event.id } })).toBe(0);
      config.set('SUPERADMIN_USER_IDS', allowlist);
      const replay = async () => {
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: { status: 'PENDING', processedAt: null },
        });
        await dispatch(id);
      };
      await prisma.adminMembership.update({
        where: { userId: operatorId },
        data: { role: 'SUPER_ADMIN' },
      });
      await prisma.adminMembership.update({
        where: { userId: secondOperator },
        data: {
          status: 'REVOKED',
          revokedAt: new Date(),
          revokedById: source.userId,
        },
      });
      await replay();
      const rows = await prisma.notification.findMany({ where: { eventId: event.id } });
      expect(rows.map((row) => row.recipientId)).toEqual([operatorId]);
      // Pending retains the legacy allowlist decision, but replay never
      // deletes/duplicates prior inbox rows and never includes an unlisted SUPER_ADMIN.
      await prisma.adminMembership.delete({ where: { userId: secondOperator } });
      await prisma.adminMembership.create({
        data: { userId: secondOperator, origin: 'LEGACY_ADMIN_INVENTORY' },
      });
      await replay();
      expect(
        (await prisma.notification.findMany({ where: { eventId: event.id } }))
          .map((row) => row.recipientId)
          .sort(),
      ).toEqual([operatorId, secondOperator].sort());
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: rows[0]!.id } })).toEqual(
        rows[0],
      );
    } finally {
      await pending;
      config.set('SUPERADMIN_USER_IDS', allowlist);
      await prisma.adminMembership.deleteMany({ where: { userId: { in: memberIds } } });
    }
  }, 30_000);
});
