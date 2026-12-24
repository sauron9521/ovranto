import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  AuthenticationStorage,
  MfaService,
  type MfaStore,
  PasswordHasher,
  Public,
} from '@nestjs/authentication';
import {
  Body,
  Controller,
  HttpCode,
  type INestApplication,
  Post,
  Req,
  UnauthorizedException,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { Request } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Prisma } from '#prisma/client';
import type { AppEnv } from '#common/config/env.schema';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import { DistributedThrottlerStorage } from '#common/rate-limit/distributed-throttler.storage';
import { PrismaService } from '#infra/database/index';
import { EnrolledDeletionCookieIntakeModule } from '../../../src/core/account-deletion-requests/enrolled-deletion-cookie-intake.module.js';
import { AccountDeletionRequestsService } from '#core/account-deletion-requests/public-api';
import { EnrolledDeletionIntake } from '../../../src/core/account-deletion-requests/services/enrolled-deletion-intake.js';
import { EnrolledDeletionCookieIntake } from '../../../src/core/account-deletion-requests/services/enrolled-deletion-cookie-intake.js';
import { recordDeletionReceipt } from '../../../src/core/account-deletion-requests/repositories/account-deletion-requests.repository.js';
import { bindDeletionCookie } from '../../../src/core/authentication/services/deletion-cookie-binding.js';
import { DeletionIntakeProofService } from '../../../src/core/authentication/services/deletion-intake-proof.service.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { enableUriVersioning } from '#common/http/uri-versioning';
import { getCsrfTrustedOrigins } from '#common/config/http.config';
import { PrivateApiNoStoreMiddleware } from '#common/http/private-api-no-store.middleware';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { codeAt, confirmPreviousTotpStep } from '../../utility/totp-code.js';

const ordinary = {
  purpose: 'ordinary',
  ordinaryMfaFlow: 'challenge-v1',
  ordinaryMfaMethod: 'totp',
};
const day = 86_400_000;
const password = 'Synthetic intake confirmation password!';
const keyring = randomBytes(32).toString('base64url');
const domain = `deletion-proof-${randomUUID()}.test`;
let app: INestApplication;
let db: PrismaService;
let config: AppConfigService;
let hash: string;

/** Test-only route. Its cookie adapter authenticates the request. */
@Public()
@Controller('users/me/account-deletion-request-rehearsal')
class DeletionHttpRehearsalController {
  constructor(private readonly intake: EnrolledDeletionCookieIntake) {}

  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(200)
  @RateLimit('auth')
  async submit(@Req() req: Request, @Body() input: unknown) {
    return this.intake.submit(req, input);
  }
}

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (
    !url ||
    process.env.DATABASE_URL !== url ||
    process.env.NODE_ENV !== 'test' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
  ) {
    throw new Error('Deletion proof tests require disposable loopback PostgreSQL');
  }
  useTestDatabase();
  const { AppModule } = await import('../../../src/app.module.js');
  const module = await Test.createTestingModule({
    imports: [AppModule, EnrolledDeletionCookieIntakeModule],
    controllers: [DeletionHttpRehearsalController],
  }).compile();
  const server = module.createNestApplication<NestExpressApplication>();
  app = server;
  enableUriVersioning(server);
  // Match the bootstrap CSRF policy for the synthetic browser origins.
  server.enableCsrfProtection({
    trustedOrigins: getCsrfTrustedOrigins(origin, [], admin, trainer),
  });
  const privateHeaders = new PrivateApiNoStoreMiddleware();
  server.use(privateHeaders.use.bind(privateHeaders));
  await server.init();
  db = app.get(PrismaService);
  config = app.get(ConfigService);
  hash = await app.get(PasswordHasher).hash(password);
}, 30_000);

afterAll(async () => {
  try {
    await db?.user.deleteMany({ where: { email: { endsWith: '@' + domain } } });
  } finally {
    await app?.close();
  }
});

async function fixture(verifierKeyring = keyring) {
  const userId = randomUUID();
  const email = userId + '@' + domain;
  await db.user.create({
    data: {
      id: userId,
      email,
      passwordHash: hash,
      role: 'ATHLETE',
      emailVerified: true,
    },
  });
  const factors = app.get(PrismaMfaStore);
  const storage = new AuthenticationStorage();
  storage.registerSource({ mfa: factors });
  const encryption = createMfaEncryptionOptions(keyring, config.getOrThrow('JWT_SECRET'));
  const mfa = new MfaService(storage, {
    mfa: { encryption, issuer: 'OVRANTO' },
  });
  const { secret } = await mfa.enroll(userId, email);
  expect(await confirmPreviousTotpStep(secret, (code) => mfa.confirm(userId, code))).toBeTruthy();

  const token = randomBytes(32).toString('base64url');
  const cookie = '__Host-sid=' + token;
  const actor = {
    userId,
    credentialId: createHash('sha256').update(token).digest('base64url'),
    realm: 'ordinary',
    purpose: 'deletion-intake',
  } as const;
  // Fixture-only issuance. No ordinary enrolled cookie is minted by the app.
  const issuedAt = new Date(Date.now() - 1000);
  await db.session.create({
    data: {
      id: actor.credentialId,
      userId,
      createdAt: issuedAt,
      lastActiveAt: issuedAt,
      expiresAt: new Date(Date.now() + 600_000),
      mfa: 'verified',
      metadata: ordinary,
    },
  });
  const proof = new DeletionIntakeProofService(
    new ConfigService<AppEnv, true>({
      MFA_ENCRYPTION_KEYS: verifierKeyring,
      JWT_SECRET: config.getOrThrow('JWT_SECRET'),
    }),
    db,
    app.get(PasswordHasher),
    factors,
    app.get(DistributedThrottlerStorage),
  );
  const intake = new EnrolledDeletionIntake(proof);
  const input = { confirm: true as const, password, totpCode: codeAt(secret) };
  const receipts = () =>
    db.accountDeletionRequest.findMany({
      where: { userId },
      select: { id: true, requestedAt: true },
    });
  const factor = () =>
    db.mfaAuthenticator.findUniqueOrThrow({
      where: { userId },
      select: { lastUsedStep: true },
    });
  return {
    actor,
    cookie,
    input,
    issuedAt,
    proof,
    intake,
    receipts,
    factor,
    secret,
  };
}

function invalidTotp(secret: string) {
  const step = Math.floor(Date.now() / 30_000);
  const nearby = new Set([-2, -1, 0, 1, 2].map((offset) => codeAt(secret, step + offset)));
  return ['100000', '200000', '300000', '400000', '500000', '600000'].find(
    (code) => !nearby.has(code),
  )!;
}

const origin = 'https://athlete.example.test';
const trainer = 'https://trainer.example.test';
const admin = 'https://admin.example.test';
const browserConfig = new ConfigService<AppEnv, true>({
  APP_URL: origin,
  TRAINER_APP_URL: trainer,
  ADMIN_APP_URL: admin,
});

// Test transport only. Keep the real AppModule separate and unchanged.
async function withTransport(
  intake: EnrolledDeletionIntake,
  run: (http: ReturnType<typeof request>) => Promise<void>,
) {
  @Controller()
  class TestTransport {
    @Post()
    @HttpCode(204)
    async submit(@Req() req: Request, @Body() input: unknown) {
      const actor = await bindDeletionCookie(req, browserConfig, db);
      if (!actor) throw new UnauthorizedException();
      await intake.submit(actor, input);
    }
  }

  const module = await Test.createTestingModule({
    controllers: [TestTransport],
  }).compile();
  const transport = module.createNestApplication();
  try {
    await transport.init();
    await run(request(transport.getHttpServer()));
  } finally {
    await transport.close();
  }
}

describe('Deletion HTTP composition rehearsal', () => {
  it('enforces CSRF, private caching, IP and account limits with persisted proof', async () => {
    const { cookie, input, receipts, factor } = await fixture();
    const before = await factor();
    const previous = {
      app: config.getOrThrow('APP_URL'),
      trainer: config.get('TRAINER_APP_URL'),
      admin: config.get('ADMIN_APP_URL'),
      keys: config.get('MFA_ENCRYPTION_KEYS'),
    };
    config.set('APP_URL', origin);
    config.set('TRAINER_APP_URL', trainer);
    config.set('ADMIN_APP_URL', admin);
    config.set('MFA_ENCRYPTION_KEYS', keyring);
    const path = '/users/me/account-deletion-request-rehearsal';
    const post = (uri = path) =>
      request(app.getHttpServer()).post(uri).set('Origin', origin).set('Cookie', cookie);
    try {
      await request(app.getHttpServer())
        .post(path)
        .set('Origin', 'https://untrusted.example.test')
        .set('Cookie', cookie)
        .send(input)
        .expect(403);
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);

      const missing = await post().send({ confirm: true, password }).expect(403);
      expect(missing.headers['cache-control']).toContain('no-store');
      const accepted = await post('/v1' + path)
        .send(input)
        .expect(200);
      expect(accepted.headers['cache-control']).toContain('no-store');
      expect(accepted.body.request.status).toBe('REQUESTED');
      await post().send(input).expect(403);
      await post('/v1' + path)
        .send(input)
        .expect(429);
      expect(await receipts()).toHaveLength(1);
    } finally {
      config.set('APP_URL', previous.app);
      config.set('TRAINER_APP_URL', previous.trainer);
      config.set('ADMIN_APP_URL', previous.admin);
      config.set('MFA_ENCRYPTION_KEYS', previous.keys);
    }
  }, 30_000);
});

describe('Deletion cookie binding with HTTP and PostgreSQL', () => {
  it('accepts only a fresh proof for the cookie owner and rejects replay', async () => {
    const { actor, cookie, input, intake, receipts, factor, secret } = await fixture();
    const other = await fixture();
    const before = await factor();
    await withTransport(intake, async (http) => {
      const post = () =>
        http
          .post('/')
          .set('Origin', origin)
          .set('Cookie', 'lang=uk; ' + cookie);
      await post()
        .send({ ...input, userId: other.actor.userId })
        .expect(403);
      await post().send({ confirm: true, password }).expect(403);
      await post()
        .send({ ...input, totpCode: invalidTotp(secret) })
        .expect(403);
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);
      await post().set('X-User-Id', other.actor.userId).send(input).expect(204);
      await post().set('Origin', trainer).send(input).expect(403);
    });
    expect(await receipts()).toHaveLength(1);
    expect(await other.receipts()).toEqual([]);
    expect(
      await bindDeletionCookie(
        { method: 'POST', headers: { origin: trainer, cookie } },
        browserConfig,
        db,
      ),
    ).toEqual(actor);
  }, 20_000);

  it('rejects ambiguous credentials and untrusted origins before proof', async () => {
    const { cookie, input, intake, receipts, factor } = await fixture();
    const before = await factor();
    const adminCookie = cookie.replace('__Host-sid', '__Host-admin-sid');
    await withTransport(intake, async (http) => {
      const post = () => http.post('/').set('Origin', origin);
      await post().send(input).expect(401);
      for (const value of [
        adminCookie,
        cookie + '; ' + adminCookie,
        cookie + '; ' + cookie,
        '__Host-sid; ' + cookie,
        cookie + '=',
        '__Host-sid=' + 'B'.repeat(43),
        '__Host-sid=' + randomBytes(32).toString('base64url'),
      ]) {
        await post().set('Cookie', value).send(input).expect(401);
      }
      await post()
        .set('Cookie', cookie)
        .set('Authorization', 'Bearer unused')
        .send(input)
        .expect(401);
      await http.post('/').set('Cookie', cookie).send(input).expect(401);
      for (const value of [admin, origin + '.invalid', 'null']) {
        await http.post('/').set('Cookie', cookie).set('Origin', value).send(input).expect(401);
      }
    });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);

  it('charges the same account quota across browser origins on verifier failure', async () => {
    const { cookie, input, intake, factor, receipts } = await fixture('');
    const before = await factor();
    await withTransport(intake, async (http) => {
      const post = (site: string) =>
        http.post('/').set('Origin', site).set('Cookie', cookie).send(input);
      for (const site of [origin, trainer, origin]) {
        const response = await post(site).expect(503);
        expect(response.body.message).toBe('Account confirmation unavailable');
      }
      await post(trainer).expect(429);
    });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);

  it('rechecks revocation after binding and before TOTP consumption', async () => {
    const { actor, cookie, input, intake, receipts, factor } = await fixture();
    const before = await factor();
    const req = { method: 'POST', headers: { origin, cookie } };
    const bound = await bindDeletionCookie(req, browserConfig, db);
    expect(bound).toEqual(actor);
    await db.session.delete({ where: { id: actor.credentialId } });
    expect(await bindDeletionCookie(req, browserConfig, db)).toBeNull();
    await expect(intake.submit(bound!, input)).rejects.toMatchObject({
      status: 403,
    });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);

  it('keeps real enrolled intake closed on both API paths even with a marked session', async () => {
    const { cookie, input, receipts, factor } = await fixture();
    const before = await factor();
    for (const prefix of ['', '/v1']) {
      await request(app.getHttpServer())
        .post(prefix + '/users/me/account-deletion-request')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .send(input)
        .expect(401);
    }
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);
});

describe('Internal enrolled deletion intake with PostgreSQL', () => {
  it('allows one concurrent claim and preserves the original receipt on fresh confirmation', async () => {
    const { actor, input, intake, receipts, secret } = await fixture();
    const outcomes = await Promise.allSettled([
      intake.submit(actor, input),
      intake.submit(actor, input),
    ]);
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((o) => o.status === 'rejected')?.reason).toMatchObject({ status: 403 });
    const rows = await receipts();
    expect(rows).toHaveLength(1);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 30_000);
      const retry = await intake.submit(actor, {
        ...input,
        totpCode: codeAt(secret),
      });
      expect(retry.request).toEqual({ ...rows[0], status: 'REQUESTED' });
      expect(await receipts()).toEqual(rows);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  it.each(['proof', 'idle', 'absolute', 'stored'] as const)(
    'rolls back the claim and receipt at the %s deadline during the write',
    async (kind) => {
      const { actor, input, proof, factor, receipts, intake } = await fixture();
      const before = await factor();
      vi.useFakeTimers({ toFake: ['Date'] });
      let wrote = false;
      try {
        const now = Date.now();
        vi.setSystemTime(now);
        const deadline = now + (kind === 'proof' ? 300_000 : 120_000);
        const where = { id: actor.credentialId };
        if (kind === 'idle') {
          const active = new Date(deadline - day);
          await db.session.update({
            where,
            data: { createdAt: active, lastActiveAt: active },
          });
        }
        if (kind === 'absolute') {
          await db.session.update({
            where,
            data: { createdAt: new Date(deadline - 7 * day) },
          });
        }
        if (kind === 'stored') {
          await db.session.update({
            where,
            data: { expiresAt: new Date(deadline) },
          });
        }
        const outcome = await proof.execute(actor, input, async (tx, id) => {
          const receipt = await recordDeletionReceipt(tx, id);
          wrote = true;
          vi.setSystemTime(deadline);
          return receipt;
        });
        expect(wrote).toBe(true);
        expect(outcome).toBeNull();
      } finally {
        vi.useRealTimers();
      }
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);
      await expect(intake.submit(actor, input)).resolves.toMatchObject({
        request: { status: 'REQUESTED' },
      });
    },
    20_000,
  );

  it.each(['before receipt', 'after receipt'] as const)(
    'rolls back the TOTP claim and permits retry on failure %s',
    async (failurePoint) => {
      const { actor, input, proof, intake, receipts, factor } = await fixture();
      const before = await factor();
      const failure = new Error('Synthetic receipt storage failure');
      let reached = false;

      await expect(
        proof.execute(actor, input, async (tx, id) => {
          reached = true;
          if (failurePoint === 'after receipt') await recordDeletionReceipt(tx, id);
          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(reached).toBe(true);
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);

      await expect(intake.submit(actor, input)).resolves.toMatchObject({
        request: { status: 'REQUESTED' },
      });
      expect(await receipts()).toHaveLength(1);
      expect(await factor()).not.toEqual(before);
    },
    20_000,
  );

  it('rolls back a claimed TOTP when MFA storage fails and permits retry', async () => {
    const { actor, input, intake, proof, receipts, factor } = await fixture();
    const before = await factor();
    const failure = new Error('Synthetic MFA storage failure');
    const factors = app.get(PrismaMfaStore);
    let claimed = false;
    const failingFactors = {
      withLockedOwner<T>(
        userId: string,
        work: (tx: Prisma.TransactionClient, store: MfaStore) => Promise<T>,
      ): Promise<T> {
        return factors.withLockedOwner(userId, (tx, store) =>
          work(
            tx,
            new Proxy(store, {
              get(target, property) {
                if (property === 'claimTotpStep') {
                  return async (...args: Parameters<MfaStore['claimTotpStep']>) => {
                    const result = await target.claimTotpStep(...args);
                    if (result) {
                      claimed = true;
                      throw failure;
                    }
                    return result;
                  };
                }
                const value: unknown = Reflect.get(target, property);
                return typeof value === 'function' ? value.bind(target) : value;
              },
            }),
          ),
        );
      },
    };
    const failingProof = new DeletionIntakeProofService(
      new ConfigService<AppEnv, true>({
        MFA_ENCRYPTION_KEYS: keyring,
        JWT_SECRET: config.getOrThrow('JWT_SECRET'),
      }),
      db,
      app.get(PasswordHasher),
      failingFactors,
      app.get(DistributedThrottlerStorage),
    );
    await expect(failingProof.execute(actor, input, recordDeletionReceipt)).rejects.toBe(failure);
    expect(claimed).toBe(true);
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
    await expect(intake.submit(actor, input)).resolves.toMatchObject({
      request: { status: 'REQUESTED' },
    });
    expect(await receipts()).toHaveLength(1);
  }, 20_000);

  it('holds the exact session through the receipt write without extending activity', async () => {
    const { actor, input, proof, issuedAt } = await fixture();
    const probe = () => db.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "sessions" WHERE "id" = ${actor.credentialId} FOR UPDATE SKIP LOCKED
    `;
    expect(await probe()).toHaveLength(1);
    const result = await proof.execute(actor, input, async (tx, id) => {
      const receipt = await recordDeletionReceipt(tx, id);
      // A separate connection cannot obtain the row for revocation yet.
      expect(await probe()).toEqual([]);
      return receipt;
    });
    expect(result).not.toBeNull();
    expect(await probe()).toHaveLength(1);
    expect(await db.session.findUniqueOrThrow({ where: { id: actor.credentialId } })).toMatchObject(
      {
        lastActiveAt: issuedAt,
      },
    );
  }, 20_000);

  it('rejects a valid session belonging to a different account', async () => {
    const { actor, input, intake, receipts, factor } = await fixture();
    const other = await fixture();
    const before = await factor();
    await expect(
      intake.submit({ ...actor, credentialId: other.actor.credentialId }, input),
    ).rejects.toMatchObject({ status: 403 });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
    expect(await other.receipts()).toEqual([]);
  }, 20_000);

  it('rejects a revoked session even when another session remains valid', async () => {
    const { actor, input, intake, receipts, factor } = await fixture();
    const before = await factor();
    const { userId, createdAt, lastActiveAt, expiresAt } = await db.session.delete({
      where: { id: actor.credentialId },
    });
    await db.session.create({
      data: {
        id: randomBytes(32).toString('base64url'),
        userId,
        createdAt,
        lastActiveAt,
        expiresAt,
        mfa: 'verified',
        metadata: ordinary,
      },
    });
    await expect(intake.submit(actor, input)).rejects.toMatchObject({
      status: 403,
    });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);

  it('rejects issuance exactly at the existing invalidation fence', async () => {
    const { actor, input, intake, receipts, factor, issuedAt } = await fixture();
    const before = await factor();
    await db.user.update({
      where: { id: actor.userId },
      data: { authInvalidatedAt: issuedAt },
    });
    await expect(intake.submit(actor, input)).rejects.toMatchObject({
      status: 403,
    });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);

  it.each([
    ['pending MFA', { mfa: 'pending' }],
    ['password only', { mfa: null }],
    ['unmarked session', { metadata: {} }],
    ['Admin realm', { metadata: { ...ordinary, purpose: 'admin' } }],
    ['other flow', { metadata: { ...ordinary, ordinaryMfaFlow: 'legacy' } }],
    ['mixed provenance', { metadata: { ...ordinary, adminMfaMethod: 'totp' } }],
    ['recovery assurance', { metadata: { ...ordinary, ordinaryMfaMethod: 'recovery' } }],
    ['expired session', { expiresAt: new Date(0) }],
    ['impossible activity', { lastActiveAt: new Date(0) }],
    ['future activity', { lastActiveAt: new Date('2100-01-01') }],
  ] as const)(
    'refuses %s before consuming a code',
    async (_, data) => {
      const { actor, cookie, input, intake, receipts, factor } = await fixture();
      const before = await factor();
      await db.session.update({ where: { id: actor.credentialId }, data });
      expect(
        await bindDeletionCookie(
          { method: 'POST', headers: { origin, cookie } },
          browserConfig,
          db,
        ),
      ).toBeNull();
      await expect(intake.submit(actor, input)).rejects.toMatchObject({
        status: 403,
      });
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);
    },
    20_000,
  );

  it('rejects another purpose, missing proof and recovery fields', async () => {
    const { actor, input, intake, receipts, factor } = await fixture();
    const before = await factor();
    const wrongPurpose = {
      ...actor,
      purpose: 'sign-in',
    } as unknown as typeof actor;
    await expect(intake.submit(wrongPurpose, input)).rejects.toMatchObject({
      status: 403,
    });
    await expect(intake.submit(actor, { confirm: true, password })).rejects.toMatchObject({
      status: 403,
    });
    await expect(intake.submit(actor, { ...input, recoveryCode: 'unused' })).rejects.toMatchObject({
      status: 403,
    });
    expect(await factor()).toEqual(before);
    expect(await receipts()).toEqual([]);
  }, 20_000);

  it.each([
    ['missing', ''],
    ['malformed', 'invalid-keyring'],
  ])(
    'refuses a %s verifier keyring without disclosing configuration',
    async (_, value) => {
      const { actor, input, intake, receipts, factor } = await fixture(value);
      const before = await factor();
      await expect(intake.submit(actor, input)).rejects.toMatchObject({
        status: 503,
        message: 'Account confirmation unavailable',
      });
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);
    },
    20_000,
  );

  it.each(['password', 'invalidation'] as const)(
    'rejects a concurrent %s change after password verification',
    async (change) => {
      const { actor, input, intake, receipts, factor } = await fixture();
      const before = await factor();
      const hasher = app.get(PasswordHasher);
      const verify = hasher.verify.bind(hasher);
      const replacement = await hasher.hash('Synthetic replacement password!');
      let changed = false;
      const spy = vi.spyOn(hasher, 'verify').mockImplementationOnce(async (...args) => {
        const ok = await verify(...args);
        if (ok) {
          await db.user.update({
            where: { id: actor.userId },
            data:
              change === 'password'
                ? { passwordHash: replacement }
                : { authInvalidatedAt: new Date() },
          });
          changed = true;
        }
        return ok;
      });
      try {
        await expect(intake.submit(actor, input)).rejects.toMatchObject({
          status: 403,
        });
        expect(changed).toBe(true);
      } finally {
        spy.mockRestore();
      }
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);
    },
    20_000,
  );

  it.each(['suspension', 'factor removal'] as const)(
    'rejects a concurrent %s after password verification',
    async (change) => {
      const { actor, input, intake, receipts, factor } = await fixture();
      const before = await factor();
      const hasher = app.get(PasswordHasher);
      const verify = hasher.verify.bind(hasher);
      let changed = false;
      const spy = vi.spyOn(hasher, 'verify').mockImplementationOnce(async (...args) => {
        const ok = await verify(...args);
        if (ok) {
          if (change === 'suspension') {
            await db.user.update({
              where: { id: actor.userId },
              data: { status: 'SUSPENDED' },
            });
          } else {
            await db.mfaAuthenticator.update({
              where: { userId: actor.userId },
              data: { confirmed: false },
            });
          }
          changed = true;
        }
        return ok;
      });
      try {
        await expect(intake.submit(actor, input)).rejects.toMatchObject({
          status: change === 'suspension' ? 401 : 403,
        });
        expect(changed).toBe(true);
      } finally {
        spy.mockRestore();
      }
      expect(await factor()).toEqual(before);
      expect(await receipts()).toEqual([]);
    },
    20_000,
  );

  it('persists failed TOTP attempts and shares the live quota without enabling enrolled intake', async () => {
    const { actor, input, intake, receipts, secret } = await fixture();
    const { userId } = actor;
    const invalid = invalidTotp(secret);
    await expect(intake.submit(actor, { ...input, totpCode: invalid })).rejects.toMatchObject({
      status: 403,
    });
    expect(await db.mfaFailure.count({ where: { userId } })).toBeGreaterThan(0);
    await expect(intake.submit(actor, { ...input, password: 'incorrect' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      app.get(AccountDeletionRequestsService).submit(userId, input),
    ).rejects.toMatchObject({ status: 403 });
    await expect(intake.submit(actor, input)).rejects.toMatchObject({
      status: 429,
    });
    expect(await receipts()).toEqual([]);
  }, 20_000);
});
