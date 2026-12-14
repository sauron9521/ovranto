import { fork, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SessionService, TokenService } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { enableUriVersioning } from '#common/http/uri-versioning';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { PrismaService } from '../../../src/infra/database/index.js';

const loopback = ['127.0.0.1', 'localhost', '[::1]'];

// ConfigModule captures environment when AppModule is imported. Use independent
// Vitest invocations, not two suites sharing a cached module/configuration.
const executable = process.env.AUTHZ_CANDIDATE_REHEARSAL === '1';
const entry = executable
  ? 'authorization-candidate.entry.mjs'
  : 'authorization-process.fixture.mjs';

describe.skipIf(process.env.AUTHZ_PROCESS_REHEARSAL !== '1')(
  'AUTHZ09 separate-process declaration rehearsal (compiled child)',
  () => {
    const ids = { athlete: randomUUID(), trainer: randomUUID(), admin: randomUUID() };
    let app: INestApplication | undefined;
    let db: PrismaService | undefined;
    let child: ChildProcess | undefined;
    let closed: Promise<void> | undefined;
    let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    let work: string | undefined;
    let candidateUrl = '';
    let baselineUrl = '';
    const original = new Map<string, string | undefined>();

    beforeAll(async () => {
      const testDb = process.env.TEST_DATABASE_URL;
      const testRedis = process.env.TEST_REDIS_URL;
      if (process.env.NODE_ENV !== 'test' || !testDb || !testRedis)
        throw new Error('Explicit test environment required');
      const postgres = new URL(testDb);
      const redis = new URL(testRedis);
      if (
        !['postgres:', 'postgresql:'].includes(postgres.protocol) ||
        !loopback.includes(postgres.hostname) ||
        !decodeURIComponent(postgres.pathname.slice(1)).toLowerCase().endsWith('_test') ||
        !['redis:', 'rediss:'].includes(redis.protocol) ||
        !loopback.includes(redis.hostname)
      )
        throw new Error('Expected disposable loopback test stores');

      const env = {
        NODE_ENV: 'test',
        AUTHZ_PROCESS_REHEARSAL: '1',
        AUTHZ_CANDIDATE_REHEARSAL: '1',
        TEST_DATABASE_URL: testDb,
        DATABASE_URL: testDb,
        TEST_REDIS_URL: testRedis,
        REDIS_URL: testRedis,
        APP_URL: 'http://localhost:3000',
        JWT_ISSUER: 'http://localhost:3000',
        CORS_ORIGINS: 'http://localhost:3000',
        JWT_SECRET: randomBytes(32).toString('base64url'),
        SUPERADMIN_USER_IDS: ids.admin,
        ADMIN_MEMBERSHIP_SHADOW_MODE: 'off',
        NOTIFICATION_DISPATCH_ENABLED: 'false',
        NOTIFICATION_EMAIL_ENABLED: 'false',
        NOTIFICATION_RETENTION_MODE: 'off',
        SMTP_URL: '',
        SMTP_RECIPIENT_ALLOWLIST: '',
        MFA_ENCRYPTION_KEYS: '',
        ADMIN_APP_URL: '',
        TRAINER_APP_URL: '',
      };
      for (const [key, value] of Object.entries(env)) {
        original.set(key, process.env[key]);
        process.env[key] = value;
      }
      const { AppModule } = await import('../../../src/app.module.js');
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .compile();
      const baseline = module.createNestApplication({ logger: false });
      app = baseline;
      enableUriVersioning(baseline);
      baseline.useGlobalPipes(new StandardSchemaValidationPipe());
      await baseline.listen(0, '127.0.0.1');
      baselineUrl = await baseline.getUrl();
      const prisma = baseline.get<PrismaService>(PrismaService);
      db = prisma;
      await prisma.user.createMany({
        data: Object.values(ids).map((id) => ({
          id,
          email: 'authz-process-' + id + '@example.test',
          passwordHash: 'fixture-only',
          role: id === ids.admin ? ('ADMIN' as const) : ('ATHLETE' as const),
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

      // An empty working directory prevents the child from loading a local .env.
      work = await mkdtemp(join(tmpdir(), 'ovranto-authz-process-'));
      const path = fileURLToPath(new URL('../../support/' + entry, import.meta.url));
      if (executable) {
        for (const override of [
          { AUTHZ_CANDIDATE_REHEARSAL: '' },
          { NODE_ENV: 'production' },
          { DATABASE_URL: 'postgresql://127.0.0.1/other_test' },
          { REDIS_URL: 'redis://127.0.0.1:1' },
          { SMTP_URL: 'smtp://127.0.0.1:25' },
          { ENABLE_OPENAPI: 'true' },
          { NOTIFICATION_DISPATCH_ENABLED: 'true' },
          { ADMIN_MEMBERSHIP_SHADOW_MODE: 'compare' },
          { APP_URL: 'https://external.example.test' },
        ]) {
          const rejected = spawnSync(process.execPath, [path], {
            cwd: work,
            env: { ...env, ...override },
            encoding: 'utf8',
            timeout: 5_000,
          });
          expect(rejected.error).toBeUndefined();
          expect(rejected.status).toBe(1);
          expect(rejected.stdout).toBe('');
          expect(rejected.stderr.trim()).toBe('AUTHZ_CANDIDATE_REFUSED');
        }
      }
      const proc = fork(path, [], {
        cwd: work,
        execArgv: [],
        env,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
      child = proc;
      const messages: { stage: string; pid: number; port: number }[] = [];
      let failed = false;
      proc.once('error', () => {
        failed = true;
      });
      proc.once('message', (message) => {
        messages.push(message as (typeof messages)[number]);
      });
      closed = new Promise<void>((resolve) =>
        proc.once('close', (code, signal) => {
          exit = { code, signal };
          failed = true;
          resolve();
        }),
      );
      await vi.waitFor(
        () => {
          expect(failed).toBe(false);
          expect(messages[0]?.stage).toBe('ready');
        },
        { timeout: 20_000, interval: 50 },
      );
      const ready = messages[0]!;
      expect(ready.pid).toBe(proc.pid);
      expect(proc.pid).not.toBe(process.pid);
      expect(Number.isInteger(ready.port)).toBe(true);
      expect(ready.port).toBeGreaterThan(0);
      expect(ready.port).toBeLessThanOrEqual(65535);
      candidateUrl = 'http://127.0.0.1:' + ready.port;
      expect(candidateUrl).not.toBe(baselineUrl);
      await request(candidateUrl).get('/health/live').expect(200);
      if (executable) {
        await request(candidateUrl).get('/health/ready').expect(200);
        await request(candidateUrl).get('/v1/users/me').expect(401);
      }
    }, 60_000);

    afterAll(async () => {
      try {
        if (child && closed) {
          if (child.connected) child.send('stop', () => undefined);
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              closed,
              new Promise<void>((resolve) => {
                timer = setTimeout(() => {
                  child?.kill('SIGKILL');
                  resolve();
                }, 5_000);
              }),
            ]);
          } finally {
            if (timer) clearTimeout(timer);
          }
          let stopTimer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              closed,
              new Promise<never>((_, reject) => {
                stopTimer = setTimeout(() => reject(new Error('Child shutdown timeout')), 5_000);
              }),
            ]);
          } finally {
            if (stopTimer) clearTimeout(stopTimer);
          }
          expect(exit).toEqual({ code: 0, signal: null });
        }
        if (db && app) {
          for (const id of Object.values(ids)) {
            await app.get(TokenService).revokeAll(id);
            await app.get(SessionService).revokeAll(id);
            await app.get(AdminCookieAuthService).sessions.revokeAll(id);
          }
          await db.outboxEvent.deleteMany({ where: { actorUserId: { in: Object.values(ids) } } });
          await db.trainerProfile.deleteMany({ where: { userId: ids.trainer } });
          await db.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
        }
      } finally {
        try {
          await app?.close();
        } finally {
          if (work) await rm(work, { recursive: true, force: true });
          for (const [key, value] of original) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
          }
        }
      }
    }, 30_000);

    it('revokes ordinary sessions and refresh families across process boundaries', async () => {
      const sessions = app!.get(SessionService);
      const first = (await sessions.create(ids.athlete)).cookie.split(';')[0]!;
      const second = (await sessions.create(ids.athlete)).cookie.split(';')[0]!;
      const foreign = (await sessions.create(ids.trainer)).cookie.split(';')[0]!;
      const tokens = await app!.get(TokenService).issue(ids.athlete);
      const bearer = 'Bearer ' + tokens.accessToken;
      for (const url of [baselineUrl, candidateUrl]) {
        for (const cookie of [first, second])
          await request(url).get('/v1/users/me').set('Cookie', cookie).expect(200);
        await request(url).get('/v1/users/me').set('Authorization', bearer).expect(200);
      }
      // A successful mutation in the child must be visible to the parent.
      await request(candidateUrl)
        .post('/v1/auth/sign-out-everywhere')
        .set('Cookie', first)
        .expect(204);
      expect(await db!.session.count({ where: { userId: ids.athlete } })).toBe(0);
      for (const url of [baselineUrl, candidateUrl]) {
        for (const cookie of [first, second])
          await request(url).get('/users/me').set('Cookie', cookie).expect(401);
        await request(url)
          .post('/v1/auth/token/refresh')
          .send({ refreshToken: tokens.refreshToken })
          .expect(401);
        await request(url).get('/users/me').set('Cookie', foreign).expect(200);
        await request(url).get('/users/me').set('Authorization', bearer).expect(200);
      }
      expect(
        await db!.refreshTokenFamily.count({ where: { userId: ids.athlete, revokedAt: null } }),
      ).toBe(0);
    }, 30_000);

    it('observes current Trainer approval without restarting the child', async () => {
      const bearer = 'Bearer ' + (await app!.get(TokenService).issue(ids.trainer)).accessToken;
      for (const url of [baselineUrl, candidateUrl])
        await request(url)
          .get('/v1/trainer-dashboard/overview')
          .set('Authorization', bearer)
          .expect(200);
      await db!.trainerProfile.update({
        where: { userId: ids.trainer },
        data: { isActive: false, revokedAt: new Date(), revokedById: ids.admin },
      });
      for (const url of [baselineUrl, candidateUrl]) {
        await request(url)
          .get('/v1/trainer-dashboard/overview')
          .set('Authorization', bearer)
          .expect(403);
        await request(url).get('/v1/users/me').set('Authorization', bearer).expect(200);
      }
    }, 30_000);

    it('revokes only Admin sessions from the baseline process', async () => {
      const sessions = app!.get(AdminCookieAuthService).sessions;
      const first = (
        await sessions.create(ids.admin, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!;
      const second = (
        await sessions.create(ids.admin, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!;
      const ordinary = (await app!.get(SessionService).create(ids.admin)).cookie.split(';')[0]!;
      for (const url of [baselineUrl, candidateUrl]) {
        for (const cookie of [first, second])
          await request(url).get('/v1/auth/admin-session').set('Cookie', cookie).expect(200);
        await request(url)
          .get('/v1/admin/notifications/unread-count')
          .set('Cookie', second)
          .expect(200);
      }
      await request(baselineUrl)
        .post('/v1/auth/admin-sessions/revoke-all')
        .set('Cookie', first)
        .expect(204);
      expect(
        await db!.session.count({
          where: { userId: ids.admin, metadata: { path: ['purpose'], equals: 'admin' } },
        }),
      ).toBe(0);
      for (const url of [baselineUrl, candidateUrl]) {
        for (const cookie of [first, second]) {
          await request(url).get('/v1/auth/admin-session').set('Cookie', cookie).expect(401);
          await request(url)
            .get('/v1/admin/notifications/unread-count')
            .set('Cookie', cookie)
            .expect(401);
        }
        await request(url).get('/v1/users/me').set('Cookie', ordinary).expect(200);
      }
    }, 30_000);
  },
);
