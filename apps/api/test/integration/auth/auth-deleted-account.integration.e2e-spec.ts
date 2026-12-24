import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { PasswordHasher } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe.each(['', '/v1'])(
  'Soft-deleted identity cannot authenticate (PostgreSQL, prefix %s)',
  (prefix) => {
    let app: INestApplication;
    let prisma: PrismaService;
    let sessions: PrismaSessionStore;
    let tokens: PrismaTokenStore;
    let userId = '';

    const email = 'soft-deleted-' + randomUUID() + '@example.test';
    const password = 'StrongPassword123!';

    beforeAll(async () => {
      useTestDatabase();

      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = moduleRef.createNestApplication();
      enableUriVersioning(app);
      app.useGlobalPipes(new StandardSchemaValidationPipe());
      await app.init();

      prisma = app.get(PrismaService);
      sessions = app.get(PrismaSessionStore);
      tokens = app.get(PrismaTokenStore);
      const hasher = app.get(PasswordHasher);
      const user = await prisma.user.create({
        data: { email, passwordHash: await hasher.hash(password) },
        select: { id: true },
      });
      userId = user.id;
    }, 30_000);

    afterAll(async () => {
      try {
        if (prisma && userId) {
          await prisma.user.deleteMany({ where: { id: userId } });
        }
      } finally {
        await app?.close();
      }
    }, 20_000);

    it('denies sessions, bearer and refresh tokens, password login, and identity reuse', async () => {
      const login = await request(app.getHttpServer())
        .post(prefix + '/auth/login')
        .send({ email, password })
        .expect(200);

      const rawSetCookie = login.headers['set-cookie'];
      const setCookies: string[] = Array.isArray(rawSetCookie)
        ? rawSetCookie
        : rawSetCookie
          ? [rawSetCookie]
          : [];
      const cookie = setCookies
        .map((item) => item.split(';', 1)[0] ?? '')
        .find((item) => item.startsWith('__Host-sid='));
      expect(cookie).toBeDefined();

      const issued = await request(app.getHttpServer())
        .post(prefix + '/auth/token')
        .send({ email, password })
        .expect(200);
      const { accessToken, refreshToken } = issued.body as {
        accessToken: string;
        refreshToken: string;
      };

      const session = await prisma.session.findFirstOrThrow({
        where: { userId },
        select: { id: true, lastActiveAt: true },
      });
      const refresh = await prisma.refreshToken.findFirstOrThrow({
        where: { userId },
        select: { id: true },
      });

      expect(await sessions.getSession(session.id)).toBeDefined();
      expect(await tokens.getRefreshToken(refresh.id)).toBeDefined();

      for (const uri of ['', '/v1']) {
        await request(app.getHttpServer())
          .get(uri + '/users/me')
          .set('Cookie', cookie!)
          .expect(200);
        await request(app.getHttpServer())
          .get(uri + '/users/me')
          .set('Authorization', 'Bearer ' + accessToken)
          .expect(200);
      }

      const deletedAt = new Date();
      await prisma.user.update({
        where: { id: userId },
        data: { deletedAt },
      });

      expect(await sessions.getSession(session.id)).toBeUndefined();
      expect(await tokens.getRefreshToken(refresh.id)).toBeUndefined();
      expect(await sessions.listUserSessions(userId)).toEqual([]);

      await sessions.touchSession(session.id, new Date(session.lastActiveAt.getTime() + 60000));
      const stored = await prisma.session.findUniqueOrThrow({
        where: { id: session.id },
        select: { lastActiveAt: true },
      });
      expect(stored.lastActiveAt).toEqual(session.lastActiveAt);

      for (const uri of ['', '/v1']) {
        for (const denied of [
          request(app.getHttpServer())
            .get(uri + '/users/me')
            .set('Cookie', cookie!),
          request(app.getHttpServer())
            .get(uri + '/users/me')
            .set('Authorization', 'Bearer ' + accessToken),
          request(app.getHttpServer())
            .post(uri + '/auth/login')
            .send({ email, password }),
          request(app.getHttpServer())
            .post(uri + '/auth/token')
            .send({ email, password }),
        ]) {
          const response = await denied.expect(401);
          expect(response.headers['cache-control']).toContain('no-store');
          expect(JSON.stringify(response.body)).not.toContain(email);
          expect(response.body).not.toHaveProperty('accessToken');
          expect(response.body).not.toHaveProperty('refreshToken');
        }

        await request(app.getHttpServer())
          .post(uri + '/auth/register')
          .send({ email, password })
          .expect(409);
      }
      // Each independently issued refresh token is tested once against its actual URI.
      const deniedRefresh = await request(app.getHttpServer())
        .post(prefix + '/auth/token/refresh')
        .send({ refreshToken })
        .expect(401);
      expect(deniedRefresh.headers['cache-control']).toContain('no-store');
      expect(JSON.stringify(deniedRefresh.body)).not.toContain(refreshToken);

      // A denied attempt cannot mint a new usable credential or resurrect the account.
      const sessionIds = await prisma.session.findMany({ where: { userId }, select: { id: true } });
      const tokenIds = await prisma.refreshToken.findMany({
        where: { userId },
        select: { id: true },
      });
      expect(sessionIds.every(({ id }) => id === session.id)).toBe(true);
      expect(tokenIds.every(({ id }) => id === refresh.id)).toBe(true);
      expect(await prisma.user.count({ where: { email } })).toBe(1);
      expect(
        await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { deletedAt: true } }),
      ).toEqual({ deletedAt });
    }, 30_000);
  },
);
