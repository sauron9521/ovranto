import { randomUUID } from 'node:crypto';

import { PasswordResetService } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { getTrustedProxies } from '../../../src/common/config/proxy.config.js';
import { enableUriVersioning } from '../../../src/common/http/uri-versioning.js';
import { DistributedThrottlerStorage } from '../../../src/common/rate-limit/distributed-throttler.storage.js';
import { RATE_LIMIT_POLICIES } from '../../../src/common/rate-limit/rate-limit.policies.js';
import { AccountRecoveryRateLimitGuard } from '../../../src/core/authentication/guards/account-recovery-rate-limit.guard.js';
import { AuthNoStoreMiddleware } from '../../../src/core/authentication/middleware/auth-no-store.middleware.js';
import { AuthAccountThrottleService } from '../../../src/core/authentication/services/auth-account-throttle.service.js';
import { AuthHttpQuotaFacade } from '../../../src/core/authentication/public-api.js';
import { PasswordResetController } from '../../../src/interfaces/public/authentication/controllers/password-reset.controller.js';

const redisUrl = process.env.TEST_REDIS_URL;
const redisDescribe = redisUrl ? describe : describe.skip;

// Use unique documentation-range /64s: the locked Nest guard normalizes IPv6
// addresses to their /64, so varying only the host portion is not a new tracker.
function clientAddresses() {
  const seed = Number.parseInt(randomUUID().slice(0, 8), 16);
  return (index: number, host = 1) => {
    const subnet = (seed + index) >>> 0;
    return `2001:db8:${(subnet >>> 16).toString(16)}:${(subnet & 0xffff).toString(16)}::${host.toString(16)}`;
  };
}

redisDescribe('Account recovery throttle (two Redis-backed HTTP apps)', () => {
  const apps: INestApplication[] = [];
  const storages: DistributedThrottlerStorage[] = [];

  async function makeApp() {
    const storage = new DistributedThrottlerStorage({
      get: (name: string) => (name === 'REDIS_URL' ? redisUrl : undefined),
    } as never);
    storages.push(storage);
    const recovery = vi.fn(async (_email: string) => undefined);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [{ ...RATE_LIMIT_POLICIES.global }],
          storage,
        }),
      ],
      controllers: [PasswordResetController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: PasswordResetService, useValue: { request: recovery } },
        { provide: DistributedThrottlerStorage, useValue: storage },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: () => 'shared-recovery-HMAC-key-for-Redis-integration',
          },
        },
        AuthAccountThrottleService,
        AuthHttpQuotaFacade,
        AccountRecoveryRateLimitGuard,
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    const authHeaders = new AuthNoStoreMiddleware();
    app.use(authHeaders.use.bind(authHeaders));
    app.getHttpAdapter().getInstance().set('trust proxy', getTrustedProxies('loopback'));
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    enableUriVersioning(app);
    apps.push(app);
    await app.init();
    return { app, recovery };
  }

  afterAll(async () => {
    for (const app of apps) {
      await app.close();
    }
    for (const storage of storages) {
      await storage.onApplicationShutdown();
    }
  });

  function forgot(app: INestApplication, ip: string, email: string, versioned = false) {
    return request(app.getHttpServer())
      .post(versioned ? '/v1/auth/password-reset/forgot' : '/auth/password-reset/forgot')
      .set('X-Forwarded-For', ip)
      .send({ email });
  }

  it('shares one atomic normalized email counter across instances and trusted client IPs', async () => {
    const [first, second] = await Promise.all([makeApp(), makeApp()]);
    const email = `redis-recovery-${randomUUID()}@example.test`;
    const ip = clientAddresses();

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        forgot(
          (index % 2 === 0 ? first : second).app,
          ip(index + 1),
          index % 2 === 0 ? email.toUpperCase() : email,
          index % 2 === 0,
        ),
      ),
    );

    expect(responses.filter((response) => response.status === 202)).toHaveLength(5);
    const denied = responses.filter((response) => response.status === 429);
    expect(denied).toHaveLength(5);
    expect(denied.every((response) => response.headers['cache-control'] === 'no-store')).toBe(true);
    expect(first.recovery.mock.calls.length + second.recovery.mock.calls.length).toBe(5);
    await forgot(second.app, ip(1), `another-${email}`).expect(202);
  });

  it('enforces the shared IPv6 subnet quota before debiting a different account quota', async () => {
    const [first, second] = await Promise.all([makeApp(), makeApp()]);
    const email = `ip-recovery-${randomUUID()}@example.test`;
    const otherEmail = `other-${email}`;
    const ip = clientAddresses();

    for (let index = 0; index < 3; index++) {
      await forgot(
        (index % 2 === 0 ? first : second).app,
        ip(1, index + 1),
        email,
        index % 2 === 0,
      ).expect(202);
    }

    const denied = await forgot(second.app, ip(1, 4), otherEmail, true).expect(429);
    expect(denied.headers['cache-control']).toBe('no-store');
    expect(Number(denied.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(denied.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(first.recovery.mock.calls.length + second.recovery.mock.calls.length).toBe(3);

    // The IP-denied request must not have consumed the other account's budget.
    for (let index = 2; index <= 6; index++) {
      await forgot((index % 2 === 0 ? first : second).app, ip(index), otherEmail).expect(202);
    }
    await forgot(first.app, ip(7), otherEmail).expect(429);
    expect(first.recovery.mock.calls.length + second.recovery.mock.calls.length).toBe(8);
  });
});
