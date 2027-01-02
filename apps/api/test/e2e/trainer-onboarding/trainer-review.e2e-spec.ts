import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { PasswordHasher } from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { TrainerReviewService } from '#core/trainer-onboarding/public-api';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Operator trainer review (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  const operatorId = randomUUID();
  const priorAllowlist = process.env.SUPERADMIN_USER_IDS;
  const password = 'StrongPassword123!';
  const users: string[] = [];
  const cookies: Record<string, string> = {};
  let pendingId: string;
  let secondId: string;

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
  const url = (id: string, action: string) => `/admin/trainer-applications/${id}/${action}`;

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Admin authorization rehearsal requires disposable loopback PostgreSQL');
    process.env.SUPERADMIN_USER_IDS = operatorId;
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

    await createUser('operator', 'ADMIN', operatorId);
    await createUser('plain-admin', 'ADMIN');
    await createUser('athlete', 'ATHLETE');
    await createUser('other', 'ATHLETE');
    await createUser('trainer', 'TRAINER');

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

  it('denies stale legacy review decisions for ACTIVE console-only membership before effects', async () => {
    const application = await prisma.trainerApplication.findUniqueOrThrow({
      where: { id: pendingId },
    });
    const events = await prisma.outboxEvent.count({ where: { actorUserId: operatorId } });
    await prisma.adminMembership.create({
      data: {
        userId: operatorId,
        status: 'ACTIVE',
        role: 'ADMIN',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: application.userId,
      },
    });
    try {
      await request(app.getHttpServer())
        .get('/admin/trainer-applications')
        .set('Cookie', asUser('operator'))
        .expect(403);
      for (const action of ['approve', 'reject', 'revoke']) {
        await request(app.getHttpServer())
          .post('/v1' + url(pendingId, action))
          .set('Cookie', asUser('operator'))
          .send({ reason: 'Synthetic denied review fixture' })
          .expect(403);
      }
      expect(
        await prisma.trainerApplication.findUniqueOrThrow({ where: { id: pendingId } }),
      ).toEqual(application);
      expect(
        await prisma.trainerProfile.findUnique({ where: { userId: application.userId } }),
      ).toBeNull();
      expect(await prisma.outboxEvent.count({ where: { actorUserId: operatorId } })).toBe(events);
    } finally {
      await prisma.adminMembership.deleteMany({ where: { userId: operatorId } });
    }
  });

  it('denies anonymous, regular admins and applicants from the review queue and decisions', async () => {
    const http = request(app.getHttpServer());
    const reason = { reason: 'Verified qualifications' };
    for (const key of ['plain-admin', 'athlete', 'trainer']) {
      await http
        .get('/admin/trainer-applications')
        .set('Cookie', asUser(key))
        .expect(key === 'plain-admin' ? 403 : 401);
    }

    for (const action of ['approve', 'reject', 'revoke']) {
      const endpoint = url(pendingId, action);
      for (const uri of [endpoint, '/v1' + endpoint]) {
        await http.post(uri).send(reason).expect('Cache-Control', 'no-store').expect(401);
        for (const key of ['plain-admin', 'athlete', 'trainer']) {
          const denied = await http
            .post(uri)
            .set('Cookie', asUser(key))
            .send(reason)
            .expect(key === 'plain-admin' ? 403 : 401);
          if (key === 'plain-admin') {
            expect(denied.body).toMatchObject({
              statusCode: 403,
              code: 'FORBIDDEN',
              message: 'Insufficient administrative permissions',
            });
            expect(denied.headers['cache-control']).toContain('no-store');
            expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
            await http.post(uri).set('Cookie', asUser(key)).send({}).expect(400);
          }
        }
      }
      await http
        .post('/v2' + endpoint)
        .set('Cookie', asUser('operator'))
        .send(reason)
        .expect(404);
    }
    expect(
      await prisma.outboxEvent.count({
        where: { eventKey: `trainer-application:${pendingId}:trainer.application.reviewed:v1` },
      }),
    ).toBe(0);
  });

  it('does not review applications with an ordinary ADMIN login session', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const ordinary = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: operator.email, password });
    expect(ordinary.status).toBe(200);
    const setCookies = ordinary.headers['set-cookie'];
    const raw = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    const cookie = raw
      .map((v) => v.split(';', 1)[0] ?? '')
      .find((v) => v.startsWith('__Host-sid='));
    expect(cookie).toBeTruthy();

    const queue = await request(app.getHttpServer())
      .get('/admin/trainer-applications')
      .set('Cookie', cookie!);
    expect(queue.status).toBe(401);
    for (const prefix of ['', '/v1']) {
      await request(app.getHttpServer())
        .post(prefix + url(pendingId, 'approve'))
        .set('Cookie', cookie!)
        .send({ reason: 'Valid credentials but wrong session purpose' })
        .expect(401);
    }
    const state = await prisma.trainerApplication.findUniqueOrThrow({ where: { id: pendingId } });
    expect(state.status).toBe('PENDING');
  });

  it('rejects bearer-only access to operator queue and decisions before any DB mutation', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: operator.email, password });
    expect(issued.status).toBe(200);
    const authorization = 'Bearer ' + issued.body.accessToken;

    const queue = await request(app.getHttpServer())
      .get('/admin/trainer-applications')
      .set('Authorization', authorization);
    const versionedQueue = await request(app.getHttpServer())
      .get('/v1/admin/trainer-applications')
      .set('Authorization', authorization);
    for (const response of [queue, versionedQueue]) {
      expect(response.status).toBe(401);
      expect(response.headers['cache-control']).toContain('no-store');
    }
    for (const prefix of ['', '/v1']) {
      for (const action of ['approve', 'reject', 'revoke']) {
        await request(app.getHttpServer())
          .post(prefix + url(pendingId, action))
          .set('Authorization', authorization)
          .send({ reason: 'Verified qualifications and paperwork' })
          .expect('Cache-Control', 'no-store')
          .expect(401);
      }
    }
    const persisted = await prisma.trainerApplication.findUniqueOrThrow({
      where: { id: pendingId },
    });
    expect(persisted.status).toBe('PENDING');
    expect(persisted.reviewerId).toBeNull();
  });

  it('rejects foreign Admin Origin before moderation changes anything', async () => {
    const cookie = asUser('operator');
    const origin = 'https://untrusted-admin-origin.invalid';
    const queue = await request(app.getHttpServer())
      .get('/admin/trainer-applications')
      .set('Origin', origin)
      .set('Cookie', cookie);
    expect(queue.status).toBe(403);

    for (const prefix of ['', '/v1']) {
      const decision = await request(app.getHttpServer())
        .post(prefix + url(pendingId, 'approve'))
        .set('Origin', origin)
        .set('Cookie', cookie)
        .send({ reason: 'Unexpected foreign origin' });
      expect([401, 403]).toContain(decision.status);
    }
    expect(
      (await prisma.trainerApplication.findUniqueOrThrow({ where: { id: pendingId } })).status,
    ).toBe('PENDING');
  });

  it('limits elevated pending queue to applications, with no cross-account access', async () => {
    const response = await request(app.getHttpServer())
      .get('/admin/trainer-applications')
      .set('Cookie', asUser('operator'));

    expect(response.status).toBe(200);
    expect(response.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: pendingId, status: 'PENDING' })]),
    );
    expect(response.headers['cache-control']).toContain('no-store');
  });

  it('serves the pending queue on v1 with the same operator and Origin requirements', async () => {
    const http = request(app.getHttpServer());
    const path = '/admin/trainer-applications';
    const cookie = asUser('operator');
    const legacy = await http.get(path).set('Cookie', cookie).expect(200);
    const versioned = await http
      .get(`/v1${path}`)
      .set('Cookie', cookie)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(versioned.body).toEqual(legacy.body);
    await http.get(`/v1${path}`).expect(401);
    for (const uri of [path, '/v1' + path]) {
      const denied = await http.get(uri).set('Cookie', asUser('plain-admin')).expect(403);
      expect(denied.body).toMatchObject({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Insufficient administrative permissions',
      });
      expect(denied.headers['cache-control']).toContain('no-store');
      expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
    }
    await http
      .get(`/v1${path}`)
      .set('Cookie', cookie)
      .set('Origin', 'https://untrusted-admin-origin.invalid')
      .expect(403);
    await http.get(`/v2${path}`).set('Cookie', cookie).expect(404);
  });

  it('revokes queue access on existing cookies when the operator configuration changes', async () => {
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const http = request(app.getHttpServer());
    const cookie = asUser('operator');
    try {
      for (const value of ['', operatorId + ',invalid']) {
        config.set('SUPERADMIN_USER_IDS', value);
        for (const uri of ['/admin/trainer-applications', '/v1/admin/trainer-applications']) {
          const denied = await http.get(uri).set('Cookie', cookie).expect(403);
          expect(denied.body).toMatchObject({
            code: 'FORBIDDEN',
            message: 'Insufficient administrative permissions',
          });
          expect(denied.headers['cache-control']).toContain('no-store');
        }
      }
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
    }
    await http.get('/admin/trainer-applications').set('Cookie', cookie).expect(200);
  });

  it('revokes decision permission on existing cookies without changing the application or publishing events', async () => {
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const http = request(app.getHttpServer());
    const cookie = asUser('operator');
    const original = await prisma.trainerApplication.findUniqueOrThrow({
      where: { id: pendingId },
    });
    const eventFilter = {
      eventKey: {
        in: [
          `trainer-application:${pendingId}:trainer.application.reviewed:v1`,
          `trainer-application:${pendingId}:trainer.application.revoked:v1`,
        ],
      },
    };
    const eventCount = await prisma.outboxEvent.count({ where: eventFilter });
    try {
      for (const value of ['', operatorId + ',invalid']) {
        config.set('SUPERADMIN_USER_IDS', value);
        for (const action of ['approve', 'reject', 'revoke']) {
          for (const prefix of ['', '/v1']) {
            const denied = await http
              .post(prefix + url(pendingId, action))
              .set('Cookie', cookie)
              .send({ reason: 'Verified qualifications' })
              .expect(403);
            expect(denied.body).toMatchObject({
              code: 'FORBIDDEN',
              message: 'Insufficient administrative permissions',
            });
            expect(denied.headers['cache-control']).toContain('no-store');
            await http
              .post(prefix + url(pendingId, action))
              .set('Cookie', cookie)
              .send({})
              .expect(400);
            await http
              .post(prefix + url('not-an-id', action))
              .set('Cookie', cookie)
              .send({ reason: 'Verified qualifications' })
              .expect(400);
          }
        }
      }
      expect(
        await prisma.trainerApplication.findUniqueOrThrow({ where: { id: pendingId } }),
      ).toEqual(original);
      expect(await prisma.outboxEvent.count({ where: eventFilter })).toBe(eventCount);
      expect(
        await prisma.trainerProfile.findUnique({ where: { userId: original.userId } }),
      ).toBeNull();
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
    }
  });

  it('rejects unexpected fields, missing reason and invalid IDs', async () => {
    for (const payload of [
      {},
      { reason: 'short' },
      { reason: 'Verified qualifications', status: 'APPROVED' },
      { reason: 'Verified qualifications', role: 'TRAINER' },
      { reason: 'Verified qualifications', userId: users[2] },
    ]) {
      const response = await request(app.getHttpServer())
        .post('/v1' + url(pendingId, 'approve'))
        .set('Cookie', asUser('operator'))
        .send(payload);
      expect(response.status).toBe(400);
    }
    const invalid = await request(app.getHttpServer())
      .post(url('not-an-id', 'approve'))
      .set('Cookie', asUser('operator'))
      .send({ reason: 'Verified qualifications' });
    expect(invalid.status).toBe(400);
  });

  it('rejects a request and persists reviewer/time without creating trainer capabilities', async () => {
    const reason = 'No valid training certificates provided';
    const response = await request(app.getHttpServer())
      .post('/v1' + url(pendingId, 'reject'))
      .set('Cookie', asUser('operator'))
      .send({ reason });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: pendingId,
      status: 'REJECTED',
      reviewerId: operatorId,
      reviewReason: reason,
    });
    expect(response.body.reviewedAt).toEqual(expect.any(String));
    const again = await request(app.getHttpServer())
      .post(url(pendingId, 'reject'))
      .set('Cookie', asUser('operator'))
      .send({ reason });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(response.body);
    expect(
      await prisma.outboxEvent.count({
        where: { eventKey: `trainer-application:${pendingId}:trainer.application.reviewed:v1` },
      }),
    ).toBe(1);
    const profile = await prisma.trainerProfile.findUnique({ where: { userId: users[2] } });
    expect(profile).toBeNull();
  });

  it('allows reapplication and atomic approval without replacing ATHLETE role', async () => {
    const apply = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('athlete'))
      .send({ applicantNote: 'Qualified coach resubmitting all required proof.' });
    expect(apply.status).toBe(201);
    secondId = apply.body.id as string;
    const reason = 'Identity and coaching credentials verified';

    const response = await request(app.getHttpServer())
      .post('/v1' + url(secondId, 'approve'))
      .set('Cookie', asUser('operator'))
      .send({ reason });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'APPROVED',
      reviewerId: operatorId,
      reviewReason: reason,
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: users[2] },
      select: { role: true, trainerProfile: true },
    });
    expect(user.role).toBe('ATHLETE');
    expect(user.trainerProfile).toMatchObject({
      isActive: true,
      approvedById: operatorId,
      revokedAt: null,
    });

    const repeat = await request(app.getHttpServer())
      .post(url(secondId, 'approve'))
      .set('Cookie', asUser('operator'))
      .send({ reason });
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(response.body);

    const mutatedReason = await request(app.getHttpServer())
      .post(url(secondId, 'approve'))
      .set('Cookie', asUser('operator'))
      .send({ reason: 'Attempt to change a completed review' });
    expect(mutatedReason.status).toBe(409);

    const selfSubmit = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('athlete'))
      .send({ applicantNote: 'Attempt to submit after approval is not allowed.' });
    expect(selfSubmit.status).toBe(403);
  });

  it('revokes both application and capability in one audited decision', async () => {
    const reason = 'Verified violation of trainer community standards';
    const response = await request(app.getHttpServer())
      .post('/v1' + url(secondId, 'revoke'))
      .set('Cookie', asUser('operator'))
      .send({ reason });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'REVOKED',
      revokedById: operatorId,
      revokeReason: reason,
      reviewReason: 'Identity and coaching credentials verified',
    });

    const profile = await prisma.trainerProfile.findUniqueOrThrow({
      where: { userId: users[2] },
    });
    expect(profile.isActive).toBe(false);
    expect(profile.revokedById).toBe(operatorId);
    expect(profile.revokedAt).toBeInstanceOf(Date);
    const retry = await request(app.getHttpServer())
      .post(url(secondId, 'revoke'))
      .set('Cookie', asUser('operator'))
      .send({ reason });
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(response.body);
    expect(
      await prisma.outboxEvent.count({
        where: { eventKey: `trainer-application:${secondId}:trainer.application.revoked:v1` },
      }),
    ).toBe(1);
    const mismatch = await request(app.getHttpServer())
      .post(url(secondId, 'revoke'))
      .set('Cookie', asUser('operator'))
      .send({ reason: 'Attempted revision of a completed action' });
    expect(mismatch.status).toBe(409);
  });

  it('keeps applicant history and allows another request after revocation', async () => {
    const submit = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('athlete'))
      .send({ applicantNote: 'Request for a second review after revocation.' });
    expect(submit.status).toBe(201);
    const histories = await prisma.trainerApplication.findMany({
      where: { userId: users[2] },
      select: { status: true },
    });
    expect(histories.map((history) => history.status).sort()).toEqual([
      'PENDING',
      'REJECTED',
      'REVOKED',
    ]);
  });

  it('allows only one competing decision across URI forms and keeps the trainer profile consistent', async () => {
    const apply = await request(app.getHttpServer())
      .post('/trainer-applications')
      .set('Cookie', asUser('other'))
      .send({ applicantNote: 'Independent application for concurrent review regression.' })
      .expect(201);
    const id = apply.body.id as string;
    const [approve, reject] = await Promise.all([
      request(app.getHttpServer())
        .post(url(id, 'approve'))
        .set('Cookie', asUser('operator'))
        .send({ reason: 'Verified concurrent approval' }),
      request(app.getHttpServer())
        .post('/v1' + url(id, 'reject'))
        .set('Cookie', asUser('operator'))
        .send({ reason: 'Verified concurrent rejection' }),
    ]);
    expect([approve.status, reject.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const application = await prisma.trainerApplication.findUniqueOrThrow({ where: { id } });
    const profile = await prisma.trainerProfile.findUnique({
      where: { userId: application.userId },
    });
    expect(application.status).toBe(approve.status === 200 ? 'APPROVED' : 'REJECTED');
    expect(application.reviewerId).toBe(operatorId);
    expect(
      await prisma.outboxEvent.count({
        where: { eventKey: `trainer-application:${id}:trainer.application.reviewed:v1` },
      }),
    ).toBe(1);
    if (approve.status === 200) expect(profile?.isActive).toBe(true);
    else expect(profile).toBeNull();
  });

  it('refuses to review if the database administrator role has been removed', async () => {
    const count = await prisma.outboxEvent.count({ where: { actorUserId: operatorId } });
    await prisma.user.update({ where: { id: operatorId }, data: { role: 'ATHLETE' } });
    try {
      const result = await request(app.getHttpServer())
        .post('/v1' + url(secondId, 'approve'))
        .set('Cookie', asUser('operator'))
        .send({ reason: 'Attempts to use revoked admin status' });
      expect(result.status).toBe(403);
      expect(await prisma.outboxEvent.count({ where: { actorUserId: operatorId } })).toBe(count);
    } finally {
      await prisma.user.update({ where: { id: operatorId }, data: { role: 'ADMIN' } });
    }
  });

  it.each(['', '/v1'])('denies queue reads suspended after authentication (%s)', async (prefix) => {
    const service = app.get(TrainerReviewService);
    const route = prefix + '/admin/trainer-applications';
    const original = service.findPending.bind(service);
    await request(app.getHttpServer()).get(route).set('Cookie', asUser('operator')).expect(200);
    const spy = vi.spyOn(service, 'findPending').mockImplementationOnce(async (...args) => {
      await prisma.user.update({ where: { id: operatorId }, data: { status: 'SUSPENDED' } });
      return original(...args);
    });
    try {
      const result = await request(app.getHttpServer())
        .get(route)
        .set('Cookie', asUser('operator'))
        .expect(403);
      expect(result.body).toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
      expect(spy).toHaveBeenCalledOnce();
      expect(Array.isArray(result.body)).toBe(false);
    } finally {
      spy.mockRestore();
      await prisma.user.update({ where: { id: operatorId }, data: { status: 'ACTIVE' } });
    }
  });

  it.each([
    ['approve', ''],
    ['reject', ''],
    ['revoke', ''],
    ['approve', '/v1'],
    ['reject', '/v1'],
    ['revoke', '/v1'],
  ] as const)(
    'denies %s suspended after authentication (%s) without effects',
    async (action, prefix) => {
      const applicant = await createUser('suspension-target', 'ATHLETE');
      const application = await request(app.getHttpServer())
        .post('/trainer-applications')
        .set('Cookie', asUser('suspension-target'))
        .send({ applicantNote: 'Synthetic application for operator suspension regression.' })
        .expect(201);
      const id = application.body.id as string;
      if (action === 'revoke') {
        await request(app.getHttpServer())
          .post(url(id, 'approve'))
          .set('Cookie', asUser('operator'))
          .send({ reason: 'Verified qualifications for suspension fixture' })
          .expect(200);
      }
      const applicationBefore = await prisma.trainerApplication.findUniqueOrThrow({
        where: { id },
      });
      const profileBefore = await prisma.trainerProfile.findUnique({
        where: { userId: applicant.id },
      });
      const eventsBefore = await prisma.outboxEvent.count({ where: { actorUserId: operatorId } });
      const service = app.get(TrainerReviewService);
      const original = service.decide.bind(service);
      const spy = vi.spyOn(service, 'decide').mockImplementationOnce(async (...args) => {
        await prisma.user.update({ where: { id: operatorId }, data: { status: 'SUSPENDED' } });
        return original(...args);
      });
      try {
        const denied = await request(app.getHttpServer())
          .post(prefix + url(id, action))
          .set('Cookie', asUser('operator'))
          .send({ reason: 'Verified review reason for suspension fixture' })
          .expect(403);
        expect(denied.body).toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
        expect(spy).toHaveBeenCalledOnce();
        expect(await prisma.trainerApplication.findUniqueOrThrow({ where: { id } })).toEqual(
          applicationBefore,
        );
        expect(await prisma.trainerProfile.findUnique({ where: { userId: applicant.id } })).toEqual(
          profileBefore,
        );
        expect(await prisma.outboxEvent.count({ where: { actorUserId: operatorId } })).toBe(
          eventsBefore,
        );
      } finally {
        spy.mockRestore();
        await prisma.user.update({ where: { id: operatorId }, data: { status: 'ACTIVE' } });
      }
    },
  );
  // Enter from the real HTTP service after authentication. Hold an uncommitted
  // operator suspension on another connection and prove the repository waits
  // for it, rather than treating the pre-update MVCC snapshot as permission.
  async function afterConcurrentSuspension<T>(operation: () => Promise<T>): Promise<T> {
    let pending: Promise<{ ok: true; value: T } | { ok: false; error: unknown }> | undefined;
    try {
      const { outcome } = await prisma.$transaction(
        async (tx) => {
          const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          await tx.user.update({ where: { id: operatorId }, data: { status: 'SUSPENDED' } });
          const outcome = operation().then(
            (value) => ({ ok: true, value }) as const,
            (error: unknown) => ({ ok: false, error }) as const,
          );
          pending = outcome;
          let blocked = false;
          for (let attempt = 0; attempt < 100; attempt++) {
            // A separate connection avoids the transaction's cached activity snapshot.
            const rows = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
              SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity AS activity
                WHERE activity.datname = current_database()
                  AND activity.query LIKE '%FOR SHARE%'
                  AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
              ) AS blocked
            `;
            if (rows[0]?.blocked) {
              blocked = true;
              break;
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 25));
          }
          expect(blocked).toBe(true);
          // Commit the suspension before the waiting operation can continue.
          return { outcome };
        },
        { timeout: 15_000 },
      );
      const result = await outcome;
      if (!result.ok) throw result.error;
      return result.value;
    } finally {
      // Drain the competing request even when the lock observation fails.
      await pending;
    }
  }

  it('serializes queue reads against an uncommitted operator suspension', async () => {
    const service = app.get(TrainerReviewService);
    const original = service.findPending.bind(service);
    const route = '/v1/admin/trainer-applications';
    await request(app.getHttpServer()).get(route).set('Cookie', asUser('operator')).expect(200);
    const spy = vi
      .spyOn(service, 'findPending')
      .mockImplementationOnce((...args) => afterConcurrentSuspension(() => original(...args)));
    try {
      const denied = await request(app.getHttpServer())
        .get(route)
        .set('Cookie', asUser('operator'))
        .expect(403);
      expect(denied.body).toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
      expect(Array.isArray(denied.body)).toBe(false);
      expect(spy).toHaveBeenCalledOnce();
      expect(await prisma.user.findUniqueOrThrow({ where: { id: operatorId } })).toMatchObject({
        status: 'SUSPENDED',
      });
    } finally {
      spy.mockRestore();
      await prisma.user.update({ where: { id: operatorId }, data: { status: 'ACTIVE' } });
    }
  }, 20_000);

  it.each(['approve', 'reject', 'revoke'] as const)(
    'serializes %s against an uncommitted operator suspension without effects',
    async (action) => {
      const applicant = await createUser('suspension-race-target', 'ATHLETE');
      const application = await request(app.getHttpServer())
        .post('/trainer-applications')
        .set('Cookie', asUser('suspension-race-target'))
        .send({ applicantNote: 'Synthetic application for concurrent suspension regression.' })
        .expect(201);
      const id = application.body.id as string;
      if (action === 'revoke') {
        await request(app.getHttpServer())
          .post(url(id, 'approve'))
          .set('Cookie', asUser('operator'))
          .send({ reason: 'Verified qualifications for the concurrency fixture' })
          .expect(200);
      }
      const stateBefore = await prisma.trainerApplication.findUniqueOrThrow({ where: { id } });
      const profileBefore = await prisma.trainerProfile.findUnique({
        where: { userId: applicant.id },
      });
      const outboxBefore = await prisma.outboxEvent.count({ where: { actorUserId: operatorId } });
      const service = app.get(TrainerReviewService);
      const original = service.decide.bind(service);
      const spy = vi
        .spyOn(service, 'decide')
        .mockImplementationOnce((...args) => afterConcurrentSuspension(() => original(...args)));
      try {
        const denied = await request(app.getHttpServer())
          .post('/v1' + url(id, action))
          .set('Cookie', asUser('operator'))
          .send({ reason: 'Verified review reason for concurrency fixture' });
        // The waiting serializable snapshot is now stale: map its 40001 to
        // the established conflict response instead of an internal error.
        expect(denied.status).toBe(409);
        expect(denied.body).toMatchObject({
          code: 'CONFLICT',
          statusCode: 409,
          message: 'Concurrent trainer application review',
        });
        expect(spy).toHaveBeenCalledOnce();
        expect(await prisma.user.findUniqueOrThrow({ where: { id: operatorId } })).toMatchObject({
          status: 'SUSPENDED',
        });
        expect(await prisma.trainerApplication.findUniqueOrThrow({ where: { id } })).toEqual(
          stateBefore,
        );
        expect(await prisma.trainerProfile.findUnique({ where: { userId: applicant.id } })).toEqual(
          profileBefore,
        );
        expect(await prisma.outboxEvent.count({ where: { actorUserId: operatorId } })).toBe(
          outboxBefore,
        );
      } finally {
        spy.mockRestore();
        await prisma.user.update({ where: { id: operatorId }, data: { status: 'ACTIVE' } });
      }
    },
    20_000,
  );
});
