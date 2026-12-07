import { enableUriVersioning } from '#common/http/uri-versioning';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AdminAuthController } from '../../../src/interfaces/admin/authentication/controllers/admin-auth.controller.js';
import { ADMIN_BROWSER_SIGN_IN } from '../../../src/interfaces/admin/authentication/admin-browser-sign-in.provider.js';
import { EmailVerificationService, SignInService, TokenService } from '@nestjs/authentication';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuthController } from '../../../src/interfaces/public/authentication/controllers/auth.controller.js';
import { EmailVerificationController } from '../../../src/interfaces/public/authentication/controllers/email-verification.controller.js';
import { TokensController } from '../../../src/interfaces/public/authentication/controllers/tokens.controller.js';
import { CredentialsService } from '../../../src/core/authentication/services/credentials.service.js';
import { AuthNoStoreMiddleware } from '../../../src/core/authentication/middleware/auth-no-store.middleware.js';

describe('Auth endpoint throttling (HTTP)', () => {
  let app: INestApplication;

  const credentials = {
    register: vi.fn().mockResolvedValue({ id: 'test-user', email: 'member@example.test' }),
    verify: vi.fn().mockResolvedValue({ id: 'test-user' }),
  };
  const signIn = {
    signIn: vi.fn().mockResolvedValue({ session: { mfa: 'none' } }),
  };
  const verification = {
    verify: vi.fn().mockResolvedValue({ email: 'member@example.test' }),
    send: vi.fn().mockResolvedValue(undefined),
  };
  const adminSignIn = { signIn: vi.fn().mockResolvedValue({ mfaRequired: true }) };
  const tokens = {
    refresh: vi.fn().mockResolvedValue({ accessToken: 'access', refreshToken: 'refresh' }),
    revoke: vi.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [{ limit: 100, ttl: 60000 }],
        }),
      ],
      controllers: [
        AuthController,
        EmailVerificationController,
        TokensController,
        AdminAuthController,
      ],
      providers: [
        { provide: CredentialsService, useValue: credentials },
        { provide: ADMIN_BROWSER_SIGN_IN, useValue: adminSignIn },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'ADMIN_APP_URL' ? 'http://admin.example.test' : undefined,
          },
        },
        { provide: SignInService, useValue: signIn },
        { provide: EmailVerificationService, useValue: verification },
        { provide: TokenService, useValue: tokens },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    const authHeaders = new AuthNoStoreMiddleware();
    app.use(authHeaders.use.bind(authHeaders));
    enableUriVersioning(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('limits registration to 3 requests/minute', async () => {
    for (let i = 0; i < 3; i++) {
      await request(app.getHttpServer())
        .post(i % 2 === 0 ? '/auth/register' : '/v1/auth/register')
        .send({ email: 'member@example.test', password: 'StrongPassword123!' })
        .expect(201);
    }

    const denied = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ email: 'member@example.test', password: 'StrongPassword123!' })
      .expect(429);

    expect(denied.headers['cache-control']).toBe('no-store');

    expect(credentials.register).toHaveBeenCalledTimes(3);
  });

  it('shares the Admin login budget across URI forms separately from ordinary login', async () => {
    const body = { email: 'admin@example.test', password: 'StrongPassword123!' };
    for (let i = 0; i < 3; i++) {
      await request(app.getHttpServer())
        .post(i % 2 === 0 ? '/auth/admin-login' : '/v1/auth/admin-login')
        .set('Origin', 'http://admin.example.test')
        .send(body)
        .expect(200);
    }
    const denied = await request(app.getHttpServer())
      .post('/v1/auth/admin-login')
      .set('Origin', 'http://admin.example.test')
      .send(body)
      .expect(429);
    expect(denied.headers['cache-control']).toBe('no-store');
    expect(adminSignIn.signIn).toHaveBeenCalledTimes(3);
    await request(app.getHttpServer()).post('/v1/auth/login').send(body).expect(200);
  });

  it('limits email verification to 8 requests/minute', async () => {
    for (let i = 0; i < 8; i++) {
      await request(app.getHttpServer())
        .post(i % 2 === 0 ? '/auth/email/verify' : '/v1/auth/email/verify')
        .send({ token: 'example-token' })
        .expect(200);
    }

    const denied = await request(app.getHttpServer())
      .post('/v1/auth/email/verify')
      .send({ token: 'example-token' })
      .expect(429);

    expect(denied.headers['cache-control']).toBe('no-store');

    expect(verification.verify).toHaveBeenCalledTimes(8);
  });

  it('allows 20 refresh operations and rejects the 21st', async () => {
    for (let i = 0; i < 20; i++) {
      await request(app.getHttpServer())
        .post(i % 2 === 0 ? '/auth/token/refresh' : '/v1/auth/token/refresh')
        .send({ refreshToken: 'example-token' })
        .expect(200);
    }

    const denied = await request(app.getHttpServer())
      .post('/v1/auth/token/refresh')
      .send({ refreshToken: 'example-token' })
      .expect(429);

    expect(denied.headers['cache-control']).toBe('no-store');

    expect(tokens.refresh).toHaveBeenCalledTimes(20);
  });

  it('limits token revocation to 10 requests/minute', async () => {
    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post(i % 2 === 0 ? '/auth/token/revoke' : '/v1/auth/token/revoke')
        .send({ refreshToken: 'example-token' })
        .expect(204);
    }

    const denied = await request(app.getHttpServer())
      .post('/v1/auth/token/revoke')
      .send({ refreshToken: 'example-token' })
      .expect(429);

    expect(denied.headers['cache-control']).toBe('no-store');

    expect(tokens.revoke).toHaveBeenCalledTimes(10);
  });
});
