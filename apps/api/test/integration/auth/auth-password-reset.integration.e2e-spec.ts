import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';
import { PasswordHasher, PasswordResetService } from '@nestjs/authentication';
import { ModulesContainer } from '@nestjs/core';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Mailer } from '@nestjs/mail';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../src/infra/database/index.js';
import { PublicAuthenticationApiModule } from '../../../src/interfaces/public/authentication/public-authentication-api.module.js';
import { PasswordResetController } from '../../../src/interfaces/public/authentication/controllers/password-reset.controller.js';
import { AuthenticationModule } from '../../../src/core/authentication/authentication.module.js';
import {
  AuthHttpQuotaFacade,
  AccountRecoveryRateLimitGuard,
} from '../../../src/core/authentication/public-api.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { TokenCleanupService } from '../../../src/core/authentication/services/token-cleanup.service.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

const originalEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  APP_URL: process.env.APP_URL,
  JWT_SECRET: process.env.JWT_SECRET,
};

const oldPassword = 'StrongPassword123!';
const newPassword = 'UpdatedPassword456!';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Password reset security (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordHasher: PasswordHasher;
  let userId = '';
  let email = '';

  const deliveries: Array<{ to: string; url: string }> = [];
  const mailer = {
    send: vi.fn(async (_mail: unknown, options: { to: string; data: { url: string } }) => {
      deliveries.push({ to: options.to, url: options.data.url });
    }),
  };

  function cookieFrom(headers: string | string[] | undefined): string {
    const cookies = Array.isArray(headers) ? headers : headers ? [headers] : [];
    const cookie = cookies
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='));
    if (!cookie) {
      throw new Error('Expected a session cookie after authentication');
    }
    return cookie;
  }

  async function requestResetLink(forEmail = email): Promise<string> {
    const previousCount = deliveries.filter((delivery) => delivery.to === forEmail).length;
    const response = await request(app.getHttpServer())
      .post('/v1/auth/password-reset/forgot')
      .send({ email: forEmail })
      .expect(202);

    expect(response.body).toEqual({});
    expect(response.headers['cache-control']).toBe('no-store');

    // PasswordResetService dispatches mail asynchronously after HTTP 202.
    const delivery = await vi.waitFor(
      () => {
        const found = deliveries.filter((item) => item.to === forEmail);
        const next = found[previousCount];
        if (!next) {
          throw new Error('Password reset email has not been delivered');
        }
        return next;
      },
      { timeout: 5_000, interval: 25 },
    );

    const token = new URL(delivery.url).searchParams.get('token');
    if (!token) {
      throw new Error('Password reset email does not contain a token');
    }
    return token;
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

    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(Mailer)
      .useValue(mailer)
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    enableUriVersioning(app);
    await app.init();
    prisma = app.get(PrismaService);
    passwordHasher = app.get(PasswordHasher);
  }, 30_000);

  beforeEach(async () => {
    deliveries.length = 0;
    mailer.send.mockClear();
    email = `password-reset-${randomUUID()}@example.test`;

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await passwordHasher.hash(oldPassword),
      },
      select: { id: true },
    });
    userId = user.id;
  });

  afterEach(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    userId = '';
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

  it('owns Password Reset in the Public API and keeps Auth providers singletons', () => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(
      modules
        .filter((module) => module.controllers.has(PasswordResetController))
        .map((module) => module.metatype),
    ).toEqual([PublicAuthenticationApiModule]);
    expect(modules.filter((module) => module.metatype === AuthenticationModule)).toHaveLength(1);
    for (const provider of [
      AuthHttpQuotaFacade,
      PrismaSessionStore,
      PrismaTokenStore,
      PrismaMfaStore,
      TokenCleanupService,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AuthenticationModule]);
    }
    expect(modules.filter((module) => module.providers.has(PasswordResetService))).toHaveLength(1);
    expect(
      modules
        .filter((module) => module.injectables.has(AccountRecoveryRateLimitGuard))
        .map((module) => module.metatype),
    ).toEqual([PublicAuthenticationApiModule]);
    expect(
      app.select(PublicAuthenticationApiModule).get(PasswordResetController, { strict: true }),
    ).toBeInstanceOf(PasswordResetController);
  });

  it('returns the same safe 202 for existing and unknown addresses', async () => {
    const unknownEmail = `missing-${randomUUID()}@example.test`;

    const known = await request(app.getHttpServer())
      .post('/auth/password-reset/forgot')
      .send({ email })
      .expect(202);
    const unknown = await request(app.getHttpServer())
      .post('/auth/password-reset/forgot')
      .send({ email: unknownEmail })
      .expect(202);

    expect(known.body).toEqual(unknown.body);
    expect(known.body).toEqual({});
    expect(known.headers['cache-control']).toBe('no-store');
    expect(unknown.headers['cache-control']).toBe('no-store');

    await vi.waitFor(
      () => {
        expect(deliveries.some((delivery) => delivery.to === email)).toBe(true);
      },
      { timeout: 5_000, interval: 25 },
    );

    expect(deliveries.some((delivery) => delivery.to === unknownEmail)).toBe(false);
    expect(
      await prisma.emailToken.count({
        where: { userId, purpose: 'password-reset' },
      }),
    ).toBeGreaterThan(0);
  });

  it('rejects invalid and expired reset links without changing credentials', async () => {
    const token = await requestResetLink();

    const invalid = await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token: randomUUID() + randomUUID(), password: newPassword })
      .expect(400);
    expect(invalid.headers['cache-control']).toBe('no-store');

    await prisma.emailToken.updateMany({
      where: { userId, purpose: 'password-reset' },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token, password: newPassword })
      .expect(400);

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: oldPassword })
      .expect(200);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: newPassword })
      .expect(401);
  });

  it('rotates the password, consumes the reset link, and revokes older sessions and refresh tokens', async () => {
    const firstLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: oldPassword })
      .expect(200);
    const secondLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: oldPassword })
      .expect(200);
    const firstCookie = cookieFrom(firstLogin.headers['set-cookie']);
    const secondCookie = cookieFrom(secondLogin.headers['set-cookie']);

    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email, password: oldPassword })
      .expect(200);
    const refreshToken = (issued.body as { refreshToken: string }).refreshToken;

    const token = await requestResetLink();
    const reset = await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token, password: newPassword })
      .expect(200);
    expect(reset.headers['cache-control']).toBe('no-store');
    expect(reset.body).toEqual({ mfaRequired: false });

    // signIn: true issues a new cookie. The two pre-reset cookies are revoked.
    const replacementCookie = cookieFrom(reset.headers['set-cookie']);
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Cookie', replacementCookie)
      .expect(200);

    for (const cookie of [firstCookie, secondCookie]) {
      await request(app.getHttpServer()).get('/users/me').set('Cookie', cookie).expect(401);
    }

    await request(app.getHttpServer())
      .post('/auth/token/refresh')
      .send({ refreshToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: oldPassword })
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: newPassword })
      .expect(200);

    await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token, password: oldPassword })
      .expect(400);

    expect(await prisma.session.count({ where: { userId } })).toBe(2);
    const families = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(families).toHaveLength(1);
    expect(families[0]?.revokedAt).toBeInstanceOf(Date);
  });

  it('invalidates a second unused reset link after resetting with the first', async () => {
    const first = await requestResetLink();
    const second = await requestResetLink();

    expect(first).not.toBe(second);

    await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token: first, password: newPassword })
      .expect(200);

    await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token: second, password: oldPassword })
      .expect(400);

    expect(
      await prisma.emailToken.count({
        where: { userId, purpose: 'password-reset' },
      }),
    ).toBe(0);
  });
  it('consumes a reset token once across concurrent legacy and v1 requests', async () => {
    const token = await requestResetLink();
    const attempts = await Promise.all([
      request(app.getHttpServer())
        .post('/auth/password-reset/reset')
        .send({ token, password: newPassword }),
      request(app.getHttpServer())
        .post('/v1/auth/password-reset/reset')
        .send({ token, password: newPassword }),
    ]);

    expect(attempts.map((response) => response.status).sort((a, b) => a - b)).toEqual([200, 400]);
    for (const response of attempts) {
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect(attempts.find((response) => response.status === 200)?.body).toEqual({
      mfaRequired: false,
    });
    expect(
      JSON.stringify(attempts.find((response) => response.status === 400)?.body),
    ).not.toContain(token);
    expect(
      await prisma.emailToken.count({
        where: { userId, purpose: 'password-reset' },
      }),
    ).toBe(0);

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: oldPassword })
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: newPassword })
      .expect(200);
  });

  it('rejects a reset link issued before account soft-delete without changing its password', async () => {
    const token = await requestResetLink();
    const original = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true },
    });

    await prisma.user.update({
      where: { id: userId },
      data: { deletedAt: new Date() },
    });

    const response = await request(app.getHttpServer())
      .post('/auth/password-reset/reset')
      .send({ token, password: newPassword });

    expect([400, 404]).toContain(response.status);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { passwordHash: true },
      }),
    ).toEqual(original);
    expect(await prisma.session.count({ where: { userId } })).toBe(0);
  });
});
