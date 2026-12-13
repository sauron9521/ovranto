import { randomUUID } from 'node:crypto';

import { SessionService, TokenService } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { enableUriVersioning } from '#common/http/uri-versioning';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

const loopback = ['127.0.0.1', 'localhost', '[::1]'];

describe('AUTHZ09 shared-store revocation across two HTTP application instances', () => {
  const apps: INestApplication[] = [];
  const ids = {
    athlete: randomUUID(),
    trainer: randomUUID(),
    admin: randomUUID(),
    otherAdmin: randomUUID(),
  };
  const originalEnv = {
    SUPERADMIN_USER_IDS: process.env.SUPERADMIN_USER_IDS,
    ADMIN_MEMBERSHIP_SHADOW_MODE: process.env.ADMIN_MEMBERSHIP_SHADOW_MODE,
    REDIS_URL: process.env.REDIS_URL,
  };
  let db: PrismaService | undefined;

  beforeAll(async () => {
    useTestDatabase();
    const postgres = new URL(process.env.TEST_DATABASE_URL!);
    const redis = new URL(process.env.TEST_REDIS_URL ?? 'redis://invalid.invalid');
    if (
      !loopback.includes(postgres.hostname) ||
      !loopback.includes(redis.hostname) ||
      !['redis:', 'rediss:'].includes(redis.protocol)
    ) {
      throw new Error('Cross-instance test requires disposable loopback PostgreSQL and test Redis');
    }
    process.env.REDIS_URL = redis.href;
    const { AppModule } = await import('../../../src/app.module.js');
    for (const candidate of [false, true]) {
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .compile();
      const app = module.createNestApplication({ logger: false });
      apps.push(app);
      app.get(ConfigService).set('SUPERADMIN_USER_IDS', ids.admin + ',' + ids.otherAdmin);
      app.get(ConfigService).set('ADMIN_MEMBERSHIP_SHADOW_MODE', 'off');
      if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
      enableUriVersioning(app);
      app.useGlobalPipes(new StandardSchemaValidationPipe());
      await app.init();
    }
    const first = apps[0]!;
    const prisma = first.get<PrismaService>(PrismaService);
    db = prisma;
    expect(apps[1]!.get(PrismaService)).not.toBe(prisma);
    expect(apps[1]!.get(SessionService)).not.toBe(first.get(SessionService));
    await prisma.user.createMany({
      data: Object.values(ids).map((id) => ({
        id,
        email: 'authz-cross-instance-' + id + '@example.test',
        passwordHash: 'fixture-only',
        role: id === ids.admin || id === ids.otherAdmin ? ('ADMIN' as const) : ('ATHLETE' as const),
      })),
    });
    await prisma.trainerProfile.create({
      data: {
        userId: ids.trainer,
        isActive: true,
        approvedAt: new Date(),
        approvedById: ids.admin,
      },
    });
  }, 60_000);

  afterAll(async () => {
    try {
      if (db) {
        const first = apps[0]!;
        for (const id of Object.values(ids)) {
          await first.get(TokenService).revokeAll(id);
          await first.get(SessionService).revokeAll(id);
          await first.get(AdminCookieAuthService).sessions.revokeAll(id);
        }
        await db.outboxEvent.deleteMany({ where: { actorUserId: { in: Object.values(ids) } } });
        await db.trainerProfile.deleteMany({ where: { userId: ids.trainer } });
        await db.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
      }
    } finally {
      try {
        await Promise.all(apps.map((app) => app.close()));
      } finally {
        for (const [key, value] of Object.entries(originalEnv)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    }
  }, 30_000);

  const http = (index: number) => request(apps[index]!.getHttpServer());
  const cookie = async (index: number, id: string) =>
    (await apps[index]!.get(SessionService).create(id)).cookie.split(';')[0]!;
  const adminCookie = async (index: number, id: string) =>
    (
      await apps[index]!.get(AdminCookieAuthService).sessions.create(id, {
        metadata: { purpose: 'admin' },
      })
    ).cookie.split(';')[0]!;

  it.each([
    [0, 1, ''],
    [1, 0, '/v1'],
  ] as const)(
    'propagates ordinary session and refresh family revocation %i -> %i',
    async (writer, reader, prefix) => {
      const first = await cookie(writer, ids.athlete);
      const second = await cookie(reader, ids.athlete);
      const foreign = await cookie(reader, ids.trainer);
      const tokens = await apps[reader]!.get(TokenService).issue(ids.athlete);
      const bearer = 'Bearer ' + tokens.accessToken;
      expect(tokens.refreshToken).toEqual(expect.any(String));
      expect(
        await db!.refreshTokenFamily.count({
          where: { userId: ids.athlete, revokedAt: null },
        }),
      ).toBe(1);
      for (const index of [writer, reader]) {
        for (const credential of [first, second]) {
          await http(index)
            .get(prefix + '/users/me')
            .set('Cookie', credential)
            .expect(200);
        }
        await http(index)
          .get(prefix + '/users/me')
          .set('Authorization', bearer)
          .expect(200);
      }
      await http(writer)
        .post(prefix + '/auth/sign-out-everywhere')
        .set('Cookie', first)
        .expect(204);
      expect(await db!.session.count({ where: { userId: ids.athlete } })).toBe(0);
      for (const index of [reader, writer]) {
        for (const credential of [first, second]) {
          await http(index)
            .get(prefix + '/users/me')
            .set('Cookie', credential)
            .expect(401);
        }
        await http(index)
          .get(prefix + '/users/me')
          .set('Cookie', foreign)
          .expect(200);
        // Short-lived access JWTs are stateless; do not invent immediate access-token revocation.
        await http(index)
          .get(prefix + '/users/me')
          .set('Authorization', bearer)
          .expect(200);
        await http(index)
          .post(prefix + '/auth/token/refresh')
          .send({ refreshToken: tokens.refreshToken })
          .expect(401);
      }
      expect(
        await db!.refreshTokenFamily.count({
          where: { userId: ids.athlete, revokedAt: null },
        }),
      ).toBe(0);
    },
    30_000,
  );

  it('reads current Trainer approval on both applications with unchanged credentials', async () => {
    const credential = await cookie(0, ids.trainer);
    const bearer = 'Bearer ' + (await apps[1]!.get(TokenService).issue(ids.trainer)).accessToken;
    const check = async (status: number) => {
      for (const index of [0, 1]) {
        for (const prefix of ['', '/v1']) {
          for (const [header, value] of [
            ['Cookie', credential],
            ['Authorization', bearer],
          ] as const) {
            const response = await http(index)
              .get(prefix + '/trainer-dashboard/overview')
              .set(header, value)
              .expect(status);
            if (status === 403)
              expect(response.body.message).toBe('Current trainer approval is required');
            await http(index)
              .get(prefix + '/users/me')
              .set(header, value)
              .expect(200);
          }
        }
      }
    };
    await check(200);
    // Commit the authority change through one application's real Prisma connection.
    // This is shared-store visibility evidence, not a replay of the Admin review transaction.
    await apps[0]!.get<PrismaService>(PrismaService).trainerProfile.update({
      where: { userId: ids.trainer },
      data: { isActive: false, revokedAt: new Date(), revokedById: ids.admin },
    });
    await check(403);
    await apps[1]!.get<PrismaService>(PrismaService).trainerProfile.update({
      where: { userId: ids.trainer },
      data: { isActive: true, revokedAt: null, revokedById: null },
    });
    await check(200);
  }, 30_000);

  it.each([
    [0, 1, ''],
    [1, 0, '/v1'],
  ] as const)(
    'isolates and revokes Admin credentials %i -> %i',
    async (writer, reader, prefix) => {
      const first = await adminCookie(writer, ids.admin);
      const second = await adminCookie(reader, ids.admin);
      const foreign = await adminCookie(reader, ids.otherAdmin);
      const ordinary = await cookie(reader, ids.admin);
      const bearer =
        'Bearer ' + (await apps[reader]!.get(TokenService).issue(ids.admin)).accessToken;
      const sessionPath = prefix + '/auth/admin-session';
      const inboxPath = prefix + '/admin/notifications/unread-count';
      const allowlist = (value: string) => {
        for (const app of apps) app.get(ConfigService).set('SUPERADMIN_USER_IDS', value);
      };
      try {
        for (const index of [writer, reader]) {
          for (const credential of [first, second]) {
            await http(index).get(sessionPath).set('Cookie', credential).expect(200);
            await http(index).get(inboxPath).set('Cookie', credential).expect(200);
          }
        }
        // The allowlist is configuration, not a shared persisted grant. Apply
        // the same change explicitly to both applications before checking it.
        allowlist(ids.otherAdmin);
        for (const index of [reader, writer]) {
          await http(index).get(inboxPath).set('Cookie', first).expect(403);
          await http(index).get(sessionPath).set('Cookie', first).expect(200);
          await http(index).get(inboxPath).set('Cookie', foreign).expect(200);
        }
        allowlist(ids.admin + ',' + ids.otherAdmin);
        await http(writer)
          .post(prefix + '/auth/admin-sessions/revoke-all')
          .set('Cookie', first)
          .expect(204);
        expect(
          await db!.session.count({
            where: { userId: ids.admin, metadata: { path: ['purpose'], equals: 'admin' } },
          }),
        ).toBe(0);
        for (const index of [reader, writer]) {
          for (const credential of [first, second]) {
            await http(index).get(sessionPath).set('Cookie', credential).expect(401);
            await http(index).get(inboxPath).set('Cookie', credential).expect(401);
          }
          await http(index).get(sessionPath).set('Cookie', foreign).expect(200);
          await http(index)
            .get(prefix + '/users/me')
            .set('Cookie', ordinary)
            .expect(200);
          await http(index)
            .get(prefix + '/users/me')
            .set('Authorization', bearer)
            .expect(200);
        }
      } finally {
        allowlist(ids.admin + ',' + ids.otherAdmin);
      }
    },
    30_000,
  );
});
