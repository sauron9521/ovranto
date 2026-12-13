import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../../../src/infra/database/index.js';
import { PublicAuthenticationApiModule } from '../../../src/interfaces/public/authentication/public-authentication-api.module.js';
import { TokensController } from '../../../src/interfaces/public/authentication/controllers/tokens.controller.js';
import { AuthenticationModule } from '../../../src/core/authentication/authentication.module.js';
import { CredentialsService } from '../../../src/core/authentication/public-api.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { TokenCleanupService } from '../../../src/core/authentication/services/token-cleanup.service.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { ThrottlerGuard } from '@nestjs/throttler';

type TokenPair = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

const password = 'StrongPassword123!';
const originalEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  APP_URL: process.env.APP_URL,
  JWT_SECRET: process.env.JWT_SECRET,
};

let app: INestApplication;
let prisma: PrismaService;
let passwordHasher: PasswordHasher;
let userId = '';
let email: string;

async function issueTokenPair(): Promise<TokenPair> {
  const response = await request(app.getHttpServer())
    .post('/v1/auth/token')
    .send({ email, password });

  expect(response.status).toBe(200);
  expect(response.body).toEqual(
    expect.objectContaining({
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
      expiresIn: expect.any(Number),
    }),
  );

  return response.body as TokenPair;
}

async function expectRefreshUnauthorized(refreshToken: string): Promise<void> {
  await request(app.getHttpServer()).post('/auth/token/refresh').send({ refreshToken }).expect(401);
}

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Auth token flow (HTTP + PostgreSQL): $mode', ({ candidate }) => {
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
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    app.useGlobalPipes(new StandardSchemaValidationPipe());

    enableUriVersioning(app);
    await app.init();

    prisma = app.get(PrismaService);
    passwordHasher = app.get(PasswordHasher);
  }, 30_000);

  beforeEach(async () => {
    email = `auth-flow-${randomUUID()}@example.com`;
    const passwordHash = await passwordHasher.hash(password);
    const user = await prisma.user.create({
      data: { email, passwordHash },
      select: { id: true },
    });
    userId = user.id;
  });

  afterEach(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
      userId = '';
    }
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (originalEnv.DATABASE_URL === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalEnv.DATABASE_URL;
      }

      if (originalEnv.APP_URL === undefined) {
        delete process.env.APP_URL;
      } else {
        process.env.APP_URL = originalEnv.APP_URL;
      }

      if (originalEnv.JWT_SECRET === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalEnv.JWT_SECRET;
      }
    }
  }, 20_000);

  it('registers the public token controller once with the existing Auth and token providers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(
      modules
        .filter((module) => module.controllers.has(TokensController))
        .map((module) => module.metatype),
    ).toEqual([PublicAuthenticationApiModule]);
    expect(modules.filter((module) => module.metatype === AuthenticationModule)).toHaveLength(1);
    for (const provider of [
      CredentialsService,
      PrismaSessionStore,
      PrismaTokenStore,
      PrismaMfaStore,
      TokenCleanupService,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AuthenticationModule]);
    }
    expect(modules.filter((module) => module.providers.has(TokenService))).toHaveLength(1);
    expect(
      app.select(PublicAuthenticationApiModule).get(TokensController, { strict: true }),
    ).toBeInstanceOf(TokensController);
  });

  it('rotates a refresh token and revokes its whole family when the old token is reused', async () => {
    const initial = await issueTokenPair();

    // Verify that the real bearer provider accepts the access token returned
    // by TokenService, rather than only checking a mocked controller result.
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${initial.accessToken}`)
      .expect(200);

    const refreshResponse = await request(app.getHttpServer())
      .post('/auth/token/refresh')
      .send({ refreshToken: initial.refreshToken })
      .expect(200);

    const rotated = refreshResponse.body as TokenPair;
    expect(rotated.accessToken).not.toBe(initial.accessToken);
    expect(rotated.refreshToken).not.toBe(initial.refreshToken);

    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${rotated.accessToken}`)
      .expect(200);

    // Reusing the spent token is treated as token theft and revokes successors.
    await expectRefreshUnauthorized(initial.refreshToken);
    await expectRefreshUnauthorized(rotated.refreshToken);

    const families = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(families).toHaveLength(1);
    expect(families[0]?.revokedAt).toBeInstanceOf(Date);

    const storedTokens = await prisma.refreshToken.findMany({
      where: { userId },
      select: { usedAt: true },
    });
    expect(storedTokens).toHaveLength(2);
    expect(storedTokens.filter((token) => token.usedAt !== null)).toHaveLength(1);
  });

  it('revokes the refresh-token family through the HTTP revoke endpoint', async () => {
    const tokens = await issueTokenPair();

    await request(app.getHttpServer())
      .post('/v1/auth/token/revoke')
      .send({ refreshToken: tokens.refreshToken })
      .expect(204);

    await expectRefreshUnauthorized(tokens.refreshToken);

    const family = await prisma.refreshTokenFamily.findFirst({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(family?.revokedAt).toBeInstanceOf(Date);
  });

  it('revokes all refresh-token families through the authenticated sign-out-everywhere endpoint', async () => {
    const tokens = await issueTokenPair();

    await request(app.getHttpServer())
      .post('/auth/sign-out-everywhere')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(204);

    await expectRefreshUnauthorized(tokens.refreshToken);

    const families = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(families).toHaveLength(1);
    expect(families[0]?.revokedAt).toBeInstanceOf(Date);

    // Existing access JWTs are stateless and remain valid until their short TTL
    // expires; sign-out-everywhere revokes sessions and refresh-token families.
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);
  });

  it('revoking one login family does not invalidate another login for the same user', async () => {
    const first = await issueTokenPair();
    const second = await issueTokenPair();

    const familiesBefore = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(familiesBefore).toHaveLength(2);
    expect(familiesBefore.every((family) => family.revokedAt === null)).toBe(true);

    await request(app.getHttpServer())
      .post('/auth/token/revoke')
      .send({ refreshToken: first.refreshToken })
      .expect(204);

    await expectRefreshUnauthorized(first.refreshToken);

    const otherLogin = await request(app.getHttpServer())
      .post('/auth/token/refresh')
      .send({ refreshToken: second.refreshToken })
      .expect(200);

    const survivingTokens = otherLogin.body as TokenPair;
    expect(survivingTokens.refreshToken).not.toBe(second.refreshToken);
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${survivingTokens.accessToken}`)
      .expect(200);

    const familiesAfter = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(familiesAfter.filter((family) => family.revokedAt !== null)).toHaveLength(1);
    expect(familiesAfter.filter((family) => family.revokedAt === null)).toHaveLength(1);
  });

  it('replaying one rotated token never revokes an unrelated login family', async () => {
    const compromised = await issueTokenPair();
    const independent = await issueTokenPair();

    const response = await request(app.getHttpServer())
      .post('/auth/token/refresh')
      .send({ refreshToken: compromised.refreshToken })
      .expect(200);

    const rotated = response.body as TokenPair;
    expect(rotated.refreshToken).not.toBe(compromised.refreshToken);

    // Reuse must quarantine only the compromised token family.
    await expectRefreshUnauthorized(compromised.refreshToken);
    await expectRefreshUnauthorized(rotated.refreshToken);

    const otherLogin = await request(app.getHttpServer())
      .post('/auth/token/refresh')
      .send({ refreshToken: independent.refreshToken })
      .expect(200);

    const independentTokens = otherLogin.body as TokenPair;
    expect(independentTokens.refreshToken).not.toBe(independent.refreshToken);

    const families = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(families).toHaveLength(2);
    expect(families.filter((family) => family.revokedAt !== null)).toHaveLength(1);
    expect(families.filter((family) => family.revokedAt === null)).toHaveLength(1);
  });

  it('rejects token issuance, refresh and bearer access after the owner is soft-deleted', async () => {
    const tokens = await issueTokenPair();

    await prisma.user.update({
      where: { id: userId },
      data: { deletedAt: new Date() },
      select: { id: true },
    });

    await request(app.getHttpServer()).post('/auth/token').send({ email, password }).expect(401);

    await expectRefreshUnauthorized(tokens.refreshToken);

    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(401);

    // Soft deletion denies authentication without silently deleting audit rows.
    expect(await prisma.refreshToken.count({ where: { userId } })).toBe(1);
    expect(await prisma.refreshTokenFamily.count({ where: { userId } })).toBe(1);
  });

  it('should reject an empty password when issuing tokens', async () => {
    await request(app.getHttpServer())
      .post('/auth/token')
      .send({
        email,
        password: '',
      })
      .expect(400);
  });

  it('should reject a whitespace-only password when issuing tokens', async () => {
    await request(app.getHttpServer())
      .post('/auth/token')
      .send({
        email,
        password: '   ',
      })
      .expect(400);
  });

  it('does not issue two usable refresh-token successors when requests race', async () => {
    const initial = await issueTokenPair();
    const responses = await Promise.all(
      ['/auth/token/refresh', '/v1/auth/token/refresh'].map((path) =>
        request(app.getHttpServer()).post(path).send({ refreshToken: initial.refreshToken }),
      ),
    );

    // A refresh token is single-use. Racing requests must never both succeed.
    const successful = responses.filter((response) => response.status === 200);
    const rejected = responses.filter((response) => response.status === 401);
    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(rejected[0]?.body)).not.toContain(initial.refreshToken);

    // The rejected reuse revokes this family, including any successor issued
    // before the replay was detected. A concurrent retry must not revive it.
    const successor = successful[0]?.body as TokenPair;
    expect(successor.refreshToken).not.toBe(initial.refreshToken);
    await expectRefreshUnauthorized(initial.refreshToken);
    await expectRefreshUnauthorized(successor.refreshToken);

    const families = await prisma.refreshTokenFamily.findMany({
      where: { userId },
      select: { revokedAt: true },
    });
    expect(families).toHaveLength(1);
    expect(families[0]?.revokedAt).toBeInstanceOf(Date);

    const persisted = await prisma.refreshToken.findMany({
      where: { userId },
      select: { usedAt: true, revoked: true, familyId: true },
    });
    // A rejected racing request may persist a candidate before detecting
    // replay. The security requirement is that no candidate remains usable.
    expect(persisted.length).toBeGreaterThanOrEqual(2);
    expect(persisted.filter((token) => token.usedAt !== null)).toHaveLength(1);
    expect(persisted.every((token) => token.revoked)).toBe(true);
    expect(new Set(persisted.map((token) => token.familyId)).size).toBe(1);
  });
});
