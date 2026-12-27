import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  AuthenticationEvents,
  PasswordHasher,
  SessionService,
  type AuthenticationEvent,
} from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../src/infra/database/index.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { compareAuthorizationResponses } from './authorization-http-parity.js';

type VisibleSession = {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  userAgent: string | null;
  current: boolean;
};

const password = 'StrongPassword123!';
const originalEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  APP_URL: process.env.APP_URL,
  JWT_SECRET: process.env.JWT_SECRET,
};

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Auth session management isolation (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordHasher: PasswordHasher;
  let firstUserId = '';
  let secondUserId = '';
  let firstEmail = '';
  let secondEmail = '';

  async function login(email: string, instance = app): Promise<string> {
    const response = await request(instance.getHttpServer())
      .post('/v1/auth/login')
      .send({ email, password })
      .expect(200);

    expect(response.body).toEqual({ mfaRequired: false });
    const raw = response.headers['set-cookie'];
    const cookies: string[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
    const cookie = cookies
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='));

    if (!cookie) {
      throw new Error('Expected __Host-sid cookie after successful login');
    }

    return cookie;
  }

  async function listWithCookie(cookie: string, instance = app): Promise<VisibleSession[]> {
    const response = await request(instance.getHttpServer())
      .get('/auth/sessions')
      .set('Cookie', cookie)
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    return response.body as VisibleSession[];
  }

  async function createApplication(): Promise<INestApplication> {
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const instance = moduleRef.createNestApplication();
    if (candidate) instance.useGlobalGuards(new AuthorizationDeclarationGuard());
    try {
      enableUriVersioning(instance);
      await instance.init();
      return instance;
    } catch (error) {
      await instance.close();
      throw error;
    }
  }

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Account authorization rehearsal requires disposable loopback PostgreSQL');
    process.env.APP_URL ||= 'http://localhost:3000';
    if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET, 'utf8') < 32) {
      process.env.JWT_SECRET = randomUUID() + randomUUID();
    }

    app = await createApplication();
    prisma = app.get(PrismaService);
    passwordHasher = app.get(PasswordHasher);
  }, 30_000);

  beforeEach(async () => {
    firstEmail = `session-owner-${randomUUID()}@example.test`;
    secondEmail = `session-other-${randomUUID()}@example.test`;
    const passwordHash = await passwordHasher.hash(password);
    const [first, second] = await prisma.$transaction([
      prisma.user.create({
        data: { email: firstEmail, passwordHash },
        select: { id: true },
      }),
      prisma.user.create({
        data: { email: secondEmail, passwordHash },
        select: { id: true },
      }),
    ]);
    firstUserId = first.id;
    secondUserId = second.id;
  });

  afterEach(async () => {
    const ids = [firstUserId, secondUserId].filter(Boolean);
    if (ids.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    firstUserId = '';
    secondUserId = '';
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      for (const key of ['DATABASE_URL', 'APP_URL', 'JWT_SECRET'] as const) {
        if (originalEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = originalEnv[key];
        }
      }
    }
  }, 20_000);

  it('lists only owned safe session fields and identifies the active cookie', async () => {
    const firstCookie = await login(firstEmail);
    const secondCookie = await login(firstEmail);
    const firstList = await listWithCookie(firstCookie);
    const secondList = await listWithCookie(secondCookie);

    expect(firstList).toHaveLength(2);
    expect(secondList).toHaveLength(2);
    expect(firstList.filter((session) => session.current)).toHaveLength(1);
    expect(secondList.filter((session) => session.current)).toHaveLength(1);

    const firstCurrent = firstList.find((session) => session.current);
    const secondCurrent = secondList.find((session) => session.current);
    expect(firstCurrent?.id).toEqual(expect.any(String));
    expect(secondCurrent?.id).toEqual(expect.any(String));
    expect(firstCurrent?.id).not.toBe(secondCurrent?.id);

    for (const session of firstList) {
      expect(Object.keys(session).sort()).toEqual([
        'createdAt',
        'current',
        'id',
        'lastActiveAt',
        'userAgent',
      ]);
      expect(session.createdAt).toEqual(expect.any(String));
      expect(session.lastActiveAt).toEqual(expect.any(String));
    }

    const persistedIds = await prisma.session.findMany({
      where: { userId: firstUserId },
      select: { id: true },
    });
    expect(firstList.map((session) => session.id).sort()).toEqual(
      persistedIds.map((session) => session.id).sort(),
    );
  });

  it('lists sessions over bearer authentication without a current cookie session', async () => {
    await login(firstEmail);
    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: firstEmail, password })
      .expect(200);

    const accessToken = (issued.body as { accessToken: string }).accessToken;
    const response = await request(app.getHttpServer())
      .get('/auth/sessions')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    const sessions = response.body as VisibleSession[];
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.current).toBe(false);
    expect(sessions[0]?.id).toEqual(expect.any(String));
    expect(sessions[0]).not.toHaveProperty('userId');
    expect(sessions[0]).not.toHaveProperty('metadata');
    expect(sessions[0]).not.toHaveProperty('expiresAt');
  });

  it("does not disclose or revoke another user's sessions and invalidates an owned session", async () => {
    const firstCookie = await login(firstEmail);
    const secondCookie = await login(firstEmail);
    const otherCookie = await login(secondEmail);

    const firstList = await listWithCookie(firstCookie);
    const secondList = await listWithCookie(secondCookie);
    const otherList = await listWithCookie(otherCookie);
    const firstId = firstList.find((session) => session.current)?.id;
    const secondId = secondList.find((session) => session.current)?.id;
    const otherId = otherList.find((session) => session.current)?.id;

    expect(firstId).toEqual(expect.any(String));
    expect(secondId).toEqual(expect.any(String));
    expect(otherId).toEqual(expect.any(String));
    expect(otherList).toHaveLength(1);
    expect(firstList.map((session) => session.id)).not.toContain(otherId);

    const compare = compareAuthorizationResponses(app);
    for (const prefix of ['', '/v1']) {
      await compare(
        () =>
          request(app.getHttpServer())
            .delete(prefix + '/auth/sessions/' + secondId)
            .set('Cookie', otherCookie),
        404,
        'handler',
      );
      await compare(
        () =>
          request(app.getHttpServer())
            .delete(prefix + '/auth/sessions/' + otherId)
            .set('Cookie', firstCookie),
        404,
        'handler',
      );
    }

    await request(app.getHttpServer()).get('/users/me').set('Cookie', secondCookie).expect(200);

    await request(app.getHttpServer())
      .delete(`/v1/auth/sessions/${secondId}`)
      .set('Cookie', firstCookie)
      .expect(204);

    await request(app.getHttpServer()).get('/users/me').set('Cookie', secondCookie).expect(401);
    await request(app.getHttpServer())
      .delete(`/auth/sessions/${secondId}`)
      .set('Cookie', firstCookie)
      .expect(404);

    await request(app.getHttpServer()).get('/users/me').set('Cookie', firstCookie).expect(200);
    await request(app.getHttpServer()).get('/users/me').set('Cookie', otherCookie).expect(200);

    const remaining = await listWithCookie(firstCookie);
    expect(remaining.map((session) => session.id)).toEqual([firstId]);
  });

  it('observes an owned session revocation across independent API applications', async () => {
    const peer = await createApplication();
    try {
      expect(peer.get(PrismaService)).not.toBe(prisma);
      const firstHttp = request(app.getHttpServer());
      const peerHttp = request(peer.getHttpServer());
      const issuedByFirst = await login(firstEmail);
      const issuedByPeer = await login(firstEmail, peer);

      await peerHttp.get('/users/me').set('Cookie', issuedByFirst).expect(200);
      await firstHttp.get('/users/me').set('Cookie', issuedByPeer).expect(200);

      const sessions = await listWithCookie(issuedByFirst, peer);
      const target = sessions.find((session) => session.current);
      if (!target) throw new Error('Expected the session issued by the first API');

      await peerHttp.delete(`/auth/sessions/${target.id}`).set('Cookie', issuedByPeer).expect(204);

      await firstHttp.get('/users/me').set('Cookie', issuedByFirst).expect(401);
      await peerHttp.get('/users/me').set('Cookie', issuedByFirst).expect(401);
      await firstHttp.get('/users/me').set('Cookie', issuedByPeer).expect(200);
      await peerHttp.get('/users/me').set('Cookie', issuedByPeer).expect(200);
    } finally {
      await peer.close();
    }
  }, 30_000);

  it.each(['cookie', 'bearer'] as const)(
    'signs out browser and mobile logins across API instances using %s authentication',
    async (credential) => {
      const peer = await createApplication();
      try {
        const firstHttp = request(app.getHttpServer());
        const peerHttp = request(peer.getHttpServer());
        const firstCookie = await login(firstEmail);
        const secondCookie = await login(firstEmail, peer);
        const otherCookie = await login(secondEmail, peer);

        async function issue(email: string, instance: INestApplication) {
          const response = await request(instance.getHttpServer())
            .post('/v1/auth/token')
            .send({ email, password })
            .expect(200);
          expect(response.body).toEqual(
            expect.objectContaining({
              accessToken: expect.any(String),
              refreshToken: expect.any(String),
            }),
          );
          return response.body as { accessToken: string; refreshToken: string };
        }

        const firstMobile = await issue(firstEmail, app);
        const secondMobile = await issue(firstEmail, peer);
        const otherMobile = await issue(secondEmail, peer);
        await peerHttp.get('/users/me').set('Cookie', firstCookie).expect(200);
        await firstHttp.get('/users/me').set('Cookie', secondCookie).expect(200);
        await firstHttp
          .get('/users/me')
          .set('Authorization', `Bearer ${secondMobile.accessToken}`)
          .expect(200);

        const signOut = peerHttp.post('/v1/auth/sign-out-everywhere');
        if (credential === 'cookie') signOut.set('Cookie', firstCookie);
        else signOut.set('Authorization', `Bearer ${firstMobile.accessToken}`);
        const response = await signOut.expect(204);
        expect(response.headers['cache-control']).toBe('no-store');

        for (const cookie of [firstCookie, secondCookie]) {
          await firstHttp.get('/users/me').set('Cookie', cookie).expect(401);
          await peerHttp.get('/users/me').set('Cookie', cookie).expect(401);
        }
        for (const token of [firstMobile.refreshToken, secondMobile.refreshToken]) {
          await firstHttp.post('/auth/token/refresh').send({ refreshToken: token }).expect(401);
          await peerHttp.post('/v1/auth/token/refresh').send({ refreshToken: token }).expect(401);
        }

        // Access JWTs are stateless; sign-out revokes refresh capability, not
        // an already issued JWT before its normal expiration.
        await peerHttp
          .get('/users/me')
          .set('Authorization', `Bearer ${firstMobile.accessToken}`)
          .expect(200);
        await firstHttp.get('/users/me').set('Cookie', otherCookie).expect(200);
        const otherRefresh = await firstHttp
          .post('/auth/token/refresh')
          .send({ refreshToken: otherMobile.refreshToken })
          .expect(200);
        await peerHttp
          .get('/users/me')
          .set('Authorization', `Bearer ${otherRefresh.body.accessToken}`)
          .expect(200);

        expect(await prisma.session.count({ where: { userId: firstUserId } })).toBe(0);
        expect(await prisma.session.count({ where: { userId: secondUserId } })).toBe(1);
        const families = await prisma.refreshTokenFamily.findMany({
          where: { userId: firstUserId },
          select: { revokedAt: true },
        });
        expect(families).toHaveLength(2);
        expect(families.every((family) => family.revokedAt instanceof Date)).toBe(true);
      } finally {
        await peer.close();
      }
    },
    30_000,
  );

  it('rejects an expired cookie before cleanup and preserves a second active login', async () => {
    const expiredCookie = await login(firstEmail);
    const activeCookie = await login(firstEmail);
    const sessions = await listWithCookie(expiredCookie);
    const expiredId = sessions.find((session) => session.current)?.id;

    if (!expiredId) {
      throw new Error('The first cookie session was not found');
    }
    await request(app.getHttpServer()).get('/users/me').set('Cookie', expiredCookie).expect(200);

    // Simulate reaching the absolute expiry deadline without running cron.
    await prisma.session.update({
      where: { id: expiredId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    // It is still persisted before the first access (cron has not run).
    expect(await prisma.session.count({ where: { id: expiredId } })).toBe(1);

    const expiredAccess = await request(app.getHttpServer())
      .get('/users/me')
      .set('Cookie', expiredCookie)
      .expect(401);
    expect(expiredAccess.headers['cache-control']).toBe('no-store');

    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set('Cookie', expiredCookie)
      .expect(401);

    // Expiration denies access immediately, without relying on nightly GC.
    await request(app.getHttpServer()).get('/users/me').set('Cookie', activeCookie).expect(200);

    await app.get(PrismaSessionStore).deleteExpiredSessions(new Date());

    expect(await prisma.session.count({ where: { id: expiredId } })).toBe(0);
    await request(app.getHttpServer()).get('/users/me').set('Cookie', activeCookie).expect(200);
    expect(await listWithCookie(activeCookie)).toHaveLength(1);
  });

  it('rejects a cookie after 24 hours of inactivity without affecting another login', async () => {
    const idleCookie = await login(firstEmail);
    const activeCookie = await login(firstEmail);
    const sessions = await listWithCookie(idleCookie);
    const idleId = sessions.find((session) => session.current)?.id;
    if (!idleId) {
      throw new Error('Could not identify the idle session');
    }

    const lastActiveAt = new Date(Date.now() - 24 * 60 * 60 * 1000 - 120_000);
    await prisma.session.update({
      where: { id: idleId },
      data: { lastActiveAt },
    });

    // Absolute expiry is still in the future. Idle TTL alone must reject it.
    const persisted = await prisma.session.findUniqueOrThrow({
      where: { id: idleId },
      select: { expiresAt: true },
    });
    expect(persisted.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const denied = await request(app.getHttpServer())
      .get('/users/me')
      .set('Cookie', idleCookie)
      .expect(401);
    expect(denied.headers['cache-control']).toBe('no-store');

    await request(app.getHttpServer()).get('/auth/sessions').set('Cookie', idleCookie).expect(401);
    await request(app.getHttpServer()).get('/users/me').set('Cookie', activeCookie).expect(200);
  });

  it('touches a recently active session and keeps its absolute expiry unchanged', async () => {
    const cookie = await login(firstEmail);
    const sessions = await listWithCookie(cookie);
    const id = sessions.find((session) => session.current)?.id;
    if (!id) {
      throw new Error('Could not identify the active session');
    }

    const absoluteBefore = await prisma.session.findUniqueOrThrow({
      where: { id },
      select: { expiresAt: true },
    });
    const priorActivity = new Date(Date.now() - 20 * 60 * 1000);
    await prisma.session.update({
      where: { id },
      data: { lastActiveAt: priorActivity },
    });

    await request(app.getHttpServer()).get('/users/me').set('Cookie', cookie).expect(200);

    const refreshed = await prisma.session.findUniqueOrThrow({
      where: { id },
      select: { lastActiveAt: true, expiresAt: true },
    });
    // Activity should move the idle clock, not the seven-day absolute clock.
    expect(refreshed.lastActiveAt.getTime()).toBeGreaterThan(priorActivity.getTime());
    expect(refreshed.expiresAt).toEqual(absoluteBefore.expiresAt);

    await request(app.getHttpServer()).get('/users/me').set('Cookie', cookie).expect(200);
  });

  it('sets a seven-day absolute lifetime and rejects an expired session despite recent activity', async () => {
    const cookie = await login(firstEmail);
    const sessions = await listWithCookie(cookie);
    const id = sessions.find((session) => session.current)?.id;
    if (!id) {
      throw new Error('Could not identify the session');
    }

    const stored = await prisma.session.findUniqueOrThrow({
      where: { id },
      select: { createdAt: true, expiresAt: true },
    });
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    expect(
      Math.abs(stored.expiresAt.getTime() - stored.createdAt.getTime() - sevenDays),
    ).toBeLessThan(5_000);

    // Even a fresh lastActiveAt must not extend an elapsed absolute expiry.
    await prisma.session.update({
      where: { id },
      data: {
        lastActiveAt: new Date(),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const denied = await request(app.getHttpServer())
      .get('/users/me')
      .set('Cookie', cookie)
      .expect(401);
    expect(denied.headers['cache-control']).toBe('no-store');
  });

  it('signs out only the presented cookie session without revoking other logins', async () => {
    const firstCookie = await login(firstEmail);
    const secondCookie = await login(firstEmail);
    const otherCookie = await login(secondEmail);

    expect(await listWithCookie(firstCookie)).toHaveLength(2);

    const signedOut = await request(app.getHttpServer())
      .post('/v1/auth/sign-out')
      .set('Cookie', firstCookie)
      .expect(204);
    expect(signedOut.headers['cache-control']).toBe('no-store');

    await request(app.getHttpServer()).get('/users/me').set('Cookie', firstCookie).expect(401);

    // Replaying a signed-out cookie must not sign out any other session.
    await request(app.getHttpServer())
      .post('/auth/sign-out')
      .set('Cookie', firstCookie)
      .expect(401);

    await request(app.getHttpServer()).get('/users/me').set('Cookie', secondCookie).expect(200);
    await request(app.getHttpServer()).get('/users/me').set('Cookie', otherCookie).expect(200);

    expect(await prisma.session.count({ where: { userId: firstUserId } })).toBe(1);
    expect(await prisma.session.count({ where: { userId: secondUserId } })).toBe(1);
  });

  it.each(['sign-out', 'revoke'] as const)(
    'reports a lost %s race without ending the rotated session or emitting a sign-out',
    async (operation) => {
      const oldCookie = await login(firstEmail);
      const otherCookie = await login(firstEmail);
      const sessions = app.get(SessionService);
      const store = app.get(PrismaSessionStore);
      const record = await sessions.validate(oldCookie.slice('__Host-sid='.length));
      if (!record) throw new Error('Expected a live session');
      let rotated: Awaited<ReturnType<SessionService['rotate']>> = null;
      const events: AuthenticationEvent[] = [];
      const subscription = app
        .get(AuthenticationEvents)
        .events$.subscribe((event) => events.push(event));
      const originalDelete = store.deleteSession.bind(store);
      // Deterministic interleaving at the actual store deletion: a real rotation
      // writes its replacement and deletes the old row before this request does.
      const deletion = vi.spyOn(store, 'deleteSession').mockImplementationOnce(async (id) => {
        expect(id).toBe(record.id);
        rotated = await sessions.rotate(record);
        expect(rotated).not.toBeNull();
        return originalDelete(id);
      });
      try {
        const response =
          operation === 'sign-out'
            ? await request(app.getHttpServer())
                .post('/auth/sign-out')
                .set('Cookie', oldCookie)
                .expect(401)
            : await request(app.getHttpServer())
                .delete(`/auth/sessions/${record.id}`)
                .set('Cookie', otherCookie)
                .expect(404);
        expect(deletion).toHaveBeenCalled();
        expect(events).not.toContainEqual(expect.objectContaining({ type: 'sign-out' }));
        if (operation === 'sign-out') {
          expect(response.headers['set-cookie']).toEqual(
            expect.arrayContaining([expect.stringContaining('__Host-sid=;')]),
          );
        }
        const replacement = rotated as Awaited<ReturnType<SessionService['rotate']>>;
        if (!replacement) throw new Error('Expected rotation to win');
        const newCookie = `__Host-sid=${replacement.token}`;
        await request(app.getHttpServer()).get('/users/me').set('Cookie', oldCookie).expect(401);
        await request(app.getHttpServer()).get('/users/me').set('Cookie', newCookie).expect(200);
        await request(app.getHttpServer()).get('/users/me').set('Cookie', otherCookie).expect(200);
        await request(app.getHttpServer())
          .post('/auth/sign-out-everywhere')
          .set('Cookie', otherCookie)
          .expect(204);
        expect(events).toContainEqual(
          expect.objectContaining({ type: 'sign-out', userId: firstUserId, everywhere: true }),
        );
        await request(app.getHttpServer()).get('/users/me').set('Cookie', newCookie).expect(401);
        expect(await prisma.session.count({ where: { userId: firstUserId } })).toBe(0);
      } finally {
        deletion.mockRestore();
        subscription.unsubscribe();
      }
    },
  );

  it('signs out all of the current user sessions without affecting another user', async () => {
    const firstCookie = await login(firstEmail);
    const secondCookie = await login(firstEmail);
    const otherCookie = await login(secondEmail);

    expect(await listWithCookie(firstCookie)).toHaveLength(2);
    expect(await listWithCookie(otherCookie)).toHaveLength(1);

    const response = await request(app.getHttpServer())
      .post('/v1/auth/sign-out-everywhere')
      .set('Cookie', firstCookie)
      .expect(204);
    expect(response.headers['cache-control']).toBe('no-store');

    for (const cookie of [firstCookie, secondCookie]) {
      await request(app.getHttpServer()).get('/users/me').set('Cookie', cookie).expect(401);
    }

    await request(app.getHttpServer()).get('/users/me').set('Cookie', otherCookie).expect(200);

    expect(await prisma.session.count({ where: { userId: firstUserId } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: secondUserId } })).toBe(1);
    expect(await listWithCookie(otherCookie)).toHaveLength(1);
  });

  it('rejects sign-out without a valid session cookie and preserves existing sessions', async () => {
    const cookie = await login(firstEmail);

    const missing = await request(app.getHttpServer()).post('/auth/sign-out').expect(401);
    expect(missing.headers['cache-control']).toBe('no-store');

    await request(app.getHttpServer())
      .post('/auth/sign-out')
      .set('Cookie', '__Host-sid=invalid-session-cookie')
      .expect(401);

    await request(app.getHttpServer()).get('/users/me').set('Cookie', cookie).expect(200);
    expect(await prisma.session.count({ where: { userId: firstUserId } })).toBe(1);
  });
});
