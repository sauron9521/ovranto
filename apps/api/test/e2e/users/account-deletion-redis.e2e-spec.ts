import { enableUriVersioning } from '#common/http/uri-versioning';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuthenticationStorage, MfaService, PasswordHasher, Public } from '@nestjs/authentication';
import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  StandardSchemaValidationPipe,
  type INestApplication,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DistributedThrottlerStorage } from '../../../src/common/rate-limit/distributed-throttler.storage.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import { EnrolledDeletionCookieIntakeModule } from '../../../src/core/account-deletion-requests/enrolled-deletion-cookie-intake.module.js';
import { EnrolledDeletionCookieIntake } from '../../../src/core/account-deletion-requests/services/enrolled-deletion-cookie-intake.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { codeAt, confirmPreviousTotpStep } from '../../utility/totp-code.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

// Test-only route for the opt-in composition. The live API does not register it.
@Public()
@Controller('users/me/account-deletion-redis-rehearsal')
class DeletionRedisRehearsalController {
  constructor(private readonly intake: EnrolledDeletionCookieIntake) {}

  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(200)
  submit(@Req() req: Request, @Body() input: unknown) {
    return this.intake.submit(req, input);
  }
}

const redisUrl = process.env.TEST_REDIS_URL;
const redisDescribe = redisUrl ? describe : describe.skip;

redisDescribe('Account deletion quota (two real HTTP apps, PostgreSQL and Redis)', () => {
  const apps: INestApplication[] = [];
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const enrolledIds = [randomUUID(), randomUUID()];
  const password = 'Test-only deletion confirmation password!';
  const path = '/users/me/account-deletion-request';
  const versionedPath = '/v1' + path;
  let prisma: PrismaService;
  let previousRedisUrl: string | undefined;

  const email = (id: string) => `deletion-quota-${id}@example.test`;

  async function makeApp() {
    const { AppModule } = await import('../../../src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule, EnrolledDeletionCookieIntakeModule],
      controllers: [DeletionRedisRehearsalController],
    })
      // Isolate the account budget from the outer per-IP HTTP quota.
      // Authentication, PostgreSQL and the registered Redis storage are real.
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const app = module.createNestApplication();
    apps.push(app);
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    return app;
  }

  beforeAll(async () => {
    useTestDatabase();
    previousRedisUrl = process.env.REDIS_URL;
    // AppModule calls ConfigModule.forRoot at import time. Set the URL
    // before loading it so the actual storage uses Redis, not memory.
    process.env.REDIS_URL = redisUrl!;
    const first = await makeApp();
    const second = await makeApp();
    const firstStorage = first.get(DistributedThrottlerStorage);
    const secondStorage = second.get(DistributedThrottlerStorage);
    expect(firstStorage).not.toBe(secondStorage);
    await expect(firstStorage.checkReadiness()).resolves.toBe(true);
    await expect(secondStorage.checkReadiness()).resolves.toBe(true);
    prisma = first.get(PrismaService);
    const passwordHash = await first.get(PasswordHasher).hash(password);
    await prisma.user.createMany({
      data: [ownerId, otherId].map((id) => ({
        id,
        email: email(id),
        passwordHash,
        emailVerified: true,
      })),
    });
  }, 30_000);

  afterAll(async () => {
    try {
      await prisma?.user.deleteMany({ where: { id: { in: [ownerId, otherId, ...enrolledIds] } } });
    } finally {
      try {
        for (const app of apps) await app.close();
      } finally {
        if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
        else process.env.REDIS_URL = previousRedisUrl;
      }
    }
  }, 20_000);

  async function login(app: INestApplication, id: string) {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: email(id), password })
      .expect(200);
    const header = response.headers['set-cookie'];
    const values = Array.isArray(header) ? header : header ? [header] : [];
    const cookie = values.find((value) => value.startsWith('__Host-sid='))?.split(';')[0];
    if (!cookie) throw new Error('Expected ordinary session cookie');
    return cookie;
  }

  it('shares the account quota across replicas, credentials and URI forms', async () => {
    const [first, second] = apps as [INestApplication, INestApplication];
    const cookie = await login(first, ownerId);
    const otherCookie = await login(second, otherId);
    const tokens = await request(second.getHttpServer())
      .post('/auth/token')
      .send({ email: email(ownerId), password })
      .expect(200);
    const bearer = 'Bearer ' + String(tokens.body.accessToken);

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) => {
        const app = index % 2 === 0 ? first : second;
        const probe = request(app.getHttpServer()).post(index < 4 ? path : versionedPath);
        if (index % 4 < 2) probe.set('Cookie', cookie);
        else probe.set('Authorization', bearer);
        return probe.send({ confirm: true, password: 'Incorrect password!' });
      }),
    );
    expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([
      403, 403, 403, 429, 429, 429, 429, 429,
    ]);

    for (const app of apps) {
      const http = request(app.getHttpServer());
      await http.post(path).set('Cookie', cookie).send({ confirm: true, password }).expect(429);
      await http
        .post(versionedPath)
        .set('Authorization', bearer)
        .send({ confirm: true, password })
        .expect(429);
      expect((await http.get(path).set('Cookie', cookie).expect(200)).body).toEqual({
        request: null,
      });
    }
    expect(await prisma.accountDeletionRequest.count({ where: { userId: ownerId } })).toBe(0);

    const accepted = await request(second.getHttpServer())
      .post(versionedPath)
      .set('Cookie', otherCookie)
      .send({ confirm: true, password })
      .expect(200);
    const receipt = await prisma.accountDeletionRequest.findUniqueOrThrow({
      where: { userId: otherId },
    });
    expect(accepted.body).toEqual({
      request: {
        id: receipt.id,
        requestedAt: receipt.requestedAt.toISOString(),
        status: 'REQUESTED',
      },
    });
    expect(
      (await request(first.getHttpServer()).get(path).set('Cookie', otherCookie).expect(200)).body,
    ).toEqual(accepted.body);
    expect(
      await prisma.user.count({
        where: { id: { in: [ownerId, otherId] }, status: 'ACTIVE', deletedAt: null },
      }),
    ).toBe(2);
  }, 20_000);
  it('shares ordinary sessions and immediate sign-out revocation across live replicas', async () => {
    const [first, second] = apps as [INestApplication, INestApplication];
    const a = request(first.getHttpServer());
    const b = request(second.getHttpServer());
    await a.get('/health/ready').expect(200);
    await b.get('/health/ready').expect(200);
    const cookie = await login(first, ownerId);
    const other = await login(second, otherId);
    expect((await b.get('/users/me').set('Cookie', cookie).expect(200)).body.id).toBe(ownerId);
    await b.post('/auth/sign-out').set('Cookie', cookie).expect(204);
    await a.get('/users/me').set('Cookie', cookie).expect(401);
    await b.get('/users/me').set('Cookie', cookie).expect(401);
    expect((await a.get('/users/me').set('Cookie', other).expect(200)).body.id).toBe(otherId);
  }, 20_000);
  it('shares enrolled cookie confirmation quota across replicas and isolates owners', async () => {
    const [first, second] = apps as [INestApplication, INestApplication];
    const configs = apps.map((app) => app.get<AppConfigService>(ConfigService));
    const previous = configs.map((config) => ({
      url: config.getOrThrow('APP_URL'),
      keys: config.get('MFA_ENCRYPTION_KEYS'),
    }));
    const origin = 'https://athlete.example.test';
    const keyring = randomBytes(32).toString('base64url');
    const [owner, other] = enrolledIds as [string, string];
    const hash = await first.get(PasswordHasher).hash(password);
    await prisma.user.createMany({
      data: enrolledIds.map((id) => ({
        id,
        email: email(id),
        passwordHash: hash,
        emailVerified: true,
      })),
    });

    // This token was valid before enrollment. It must never satisfy cookie proof.
    const token = await request(first.getHttpServer())
      .post('/auth/token')
      .send({ email: email(owner), password })
      .expect(200);
    const bearer = 'Bearer ' + String(token.body.accessToken);
    await request(second.getHttpServer()).get('/users/me').set('Authorization', bearer).expect(200);

    const storage = new AuthenticationStorage();
    storage.registerSource({ mfa: first.get(PrismaMfaStore) });
    const mfa = new MfaService(storage, {
      mfa: {
        encryption: createMfaEncryptionOptions(keyring, configs[0]!.getOrThrow('JWT_SECRET')),
        issuer: 'OVRANTO',
      },
    });
    const cookies: string[] = [];
    const secrets: string[] = [];
    for (const id of enrolledIds) {
      const { secret } = await mfa.enroll(id, email(id));
      expect(await confirmPreviousTotpStep(secret, (code) => mfa.confirm(id, code))).toBeTruthy();
      secrets.push(secret);
      // Only the fixture creates this future ordinary MFA session marker.
      const raw = randomBytes(32).toString('base64url');
      const now = new Date(Date.now() - 1000);
      await prisma.session.create({
        data: {
          id: createHash('sha256').update(raw).digest('base64url'),
          userId: id,
          createdAt: now,
          lastActiveAt: now,
          expiresAt: new Date(Date.now() + 600_000),
          mfa: 'verified',
          metadata: {
            purpose: 'ordinary',
            ordinaryMfaFlow: 'challenge-v1',
            ordinaryMfaMethod: 'totp',
          },
        },
      });
      cookies.push('__Host-sid=' + raw);
    }

    try {
      for (const config of configs) {
        config.set('APP_URL', origin);
        config.set('MFA_ENCRYPTION_KEYS', keyring);
      }
      const path = '/users/me/account-deletion-redis-rehearsal';
      const send = (app: INestApplication, cookie: string, input: object, version = '') =>
        request(app.getHttpServer())
          .post(version + path)
          .set('Origin', origin)
          .set('Cookie', cookie)
          .send(input);
      const ownerCookie = cookies[0]!;
      const otherCookie = cookies[1]!;
      const before = await prisma.mfaAuthenticator.findUniqueOrThrow({ where: { userId: owner } });
      await request(second.getHttpServer())
        .post(path)
        .set('Origin', origin)
        .set('Authorization', bearer)
        .send({ confirm: true, password, totpCode: codeAt(secrets[0]!) })
        .expect(401);
      await request(first.getHttpServer())
        .post(path)
        .set('Origin', origin)
        .set('Authorization', bearer)
        .set('Cookie', ownerCookie)
        .send({ confirm: true, password, totpCode: codeAt(secrets[0]!) })
        .expect(401);

      const attempts = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          send(
            apps[i % 2]!,
            ownerCookie,
            { confirm: true, password: 'Incorrect password!', totpCode: '000000' },
            i % 2 ? '/v1' : '',
          ),
        ),
      );
      expect(attempts.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        403, 403, 403, 429, 429, 429, 429, 429,
      ]);
      await send(second, ownerCookie, {
        confirm: true,
        password,
        totpCode: codeAt(secrets[0]!),
      }).expect(429);
      expect(
        await prisma.mfaAuthenticator.findUniqueOrThrow({ where: { userId: owner } }),
      ).toMatchObject({
        lastUsedStep: before.lastUsedStep,
      });
      expect(await prisma.accountDeletionRequest.count({ where: { userId: owner } })).toBe(0);

      const input = { confirm: true, password, totpCode: codeAt(secrets[1]!) };
      const accepted = await send(second, otherCookie, input, '/v1').expect(200);
      expect(accepted.body.request.status).toBe('REQUESTED');
      await send(first, otherCookie, input).expect(403);
      expect(await prisma.accountDeletionRequest.count({ where: { userId: other } })).toBe(1);
    } finally {
      configs.forEach((config, i) => {
        config.set('APP_URL', previous[i]!.url);
        config.set('MFA_ENCRYPTION_KEYS', previous[i]!.keys);
      });
    }
  }, 60_000);
});
