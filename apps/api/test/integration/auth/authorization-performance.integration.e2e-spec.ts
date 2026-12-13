import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { SessionService, TokenService } from '@nestjs/authentication';
import { Logger, StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { enableUriVersioning } from '#common/http/uri-versioning';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

const WARMUPS = 2;
const SAMPLES = 25;
type Mode = 'baseline' | 'rehearsal';
type Actor = 'guest' | 'athlete-cookie' | 'athlete-bearer' | 'trainer-bearer' | 'admin-cookie';

const scenarios = [
  ['health', '/health/live', 'guest', 200],
  ['profile-cookie', '/users/me', 'athlete-cookie', 200],
  ['profile-bearer-v1', '/v1/users/me', 'athlete-bearer', 200],
  ['workouts-v1', '/v1/workouts?view=summary&limit=20', 'athlete-bearer', 200],
  ['trainer-programs', '/training-programs?limit=20', 'trainer-bearer', 200],
  ['inbox-v1', '/v1/notifications/unread-count', 'athlete-cookie', 200],
  ['admin-session', '/auth/admin-session', 'admin-cookie', 200],
  ['admin-inbox-v1', '/v1/admin/notifications/unread-count', 'admin-cookie', 200],
  ['guest-denial', '/users/me', 'guest', 401],
  ['realm-denial', '/v1/auth/admin-session', 'athlete-bearer', 401],
] as const;

type Scenario = (typeof scenarios)[number];
type Observation = { latency: number; calls: number; databaseMs: number };

function summarize(values: number[]) {
  expect(values).toHaveLength(SAMPLES);
  expect(values.every((value) => Number.isFinite(value) && value >= 0)).toBe(true);
  const sorted = [...values].sort((a, b) => a - b);
  return {
    min: sorted[0]!,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1]!,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!,
    max: sorted.at(-1)!,
  };
}

function summarizeMode(values: Observation[]) {
  return {
    latencyMs: summarize(values.map((value) => value.latency)),
    databaseCalls: summarize(values.map((value) => value.calls)),
    databaseCallTotalMs: summarize(values.map((value) => value.databaseMs)),
  };
}

function comparable(response: request.Response) {
  const body = response.body as Record<string, unknown>;
  if (response.status >= 400) {
    expect(body.requestId).toBe(response.headers['x-request-id']);
    expect(body.timestamp).toEqual(expect.any(String));
  }
  return {
    status: response.status,
    cache: response.headers['cache-control'],
    contentType: response.headers['content-type'],
    body: response.status >= 400 ? { ...body, requestId: null, timestamp: null } : body,
  };
}

describe('AUTHZ09.5a paired HTTP profile (disposable PostgreSQL)', () => {
  const apps: Partial<Record<Mode, INestApplication>> = {};
  const ids = { athlete: randomUUID(), trainer: randomUUID(), admin: randomUUID() };
  const headers: Partial<Record<Actor, readonly [string, string]>> = {};
  const previousAllowlist = process.env.SUPERADMIN_USER_IDS;
  const previousShadowMode = process.env.ADMIN_MEMBERSHIP_SHADOW_MODE;
  let prisma: PrismaService | undefined;
  let postgresVersion = '';

  beforeAll(async () => {
    useTestDatabase();
    const url = new URL(process.env.TEST_DATABASE_URL!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      throw new Error('Authorization profile requires loopback disposable PostgreSQL');
    }
    const { AppModule } = await import('../../../src/app.module.js');
    for (const mode of ['baseline', 'rehearsal'] as const) {
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .compile();
      const app = module.createNestApplication();
      apps[mode] = app;
      app.get(ConfigService).set('SUPERADMIN_USER_IDS', ids.admin);
      app.get(ConfigService).set('ADMIN_MEMBERSHIP_SHADOW_MODE', 'off');
      if (mode === 'rehearsal') app.useGlobalGuards(new AuthorizationDeclarationGuard());
      enableUriVersioning(app);
      app.useGlobalPipes(new StandardSchemaValidationPipe());
      await app.init();
    }

    const baseline = apps.baseline!;
    const db = baseline.get<PrismaService>(PrismaService);
    prisma = db;
    const versions = await db.$queryRaw<
      { version: string }[]
    >`SELECT current_setting('server_version_num') AS version`;
    postgresVersion = versions[0]?.version ?? '';
    expect(postgresVersion).toMatch(/^\d{5,6}$/);

    await db.user.createMany({
      data: Object.values(ids).map((id) => ({
        id,
        email: 'authz-profile-' + id + '@example.test',
        passwordHash: 'fixture-only',
        role: id === ids.admin ? ('ADMIN' as const) : ('ATHLETE' as const),
      })),
    });
    await db.trainerProfile.create({
      data: {
        userId: ids.trainer,
        isActive: true,
        approvedAt: new Date(),
        approvedById: ids.admin,
      },
    });
    const sessions = baseline.get(SessionService);
    const tokens = baseline.get(TokenService);
    headers['athlete-cookie'] = [
      'Cookie',
      (await sessions.create(ids.athlete)).cookie.split(';')[0]!,
    ];
    headers['athlete-bearer'] = [
      'Authorization',
      'Bearer ' + (await tokens.issue(ids.athlete)).accessToken,
    ];
    headers['trainer-bearer'] = [
      'Authorization',
      'Bearer ' + (await tokens.issue(ids.trainer)).accessToken,
    ];
    headers['admin-cookie'] = [
      'Cookie',
      (
        await baseline
          .get(AdminCookieAuthService)
          .sessions.create(ids.admin, { metadata: { purpose: 'admin' } })
      ).cookie.split(';')[0]!,
    ];
  }, 60_000);

  afterAll(async () => {
    try {
      if (prisma) {
        const baseline = apps.baseline!;
        for (const id of Object.values(ids)) {
          await baseline.get(TokenService).revokeAll(id);
          await baseline.get(SessionService).revokeAll(id);
        }
        await prisma.trainerProfile.deleteMany({ where: { userId: ids.trainer } });
        await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
      }
    } finally {
      try {
        await Promise.all([apps.baseline?.close(), apps.rehearsal?.close()]);
      } finally {
        if (previousAllowlist === undefined) delete process.env.SUPERADMIN_USER_IDS;
        else process.env.SUPERADMIN_USER_IDS = previousAllowlist;
        if (previousShadowMode === undefined) delete process.env.ADMIN_MEMBERSHIP_SHADOW_MODE;
        else process.env.ADMIN_MEMBERSHIP_SHADOW_MODE = previousShadowMode;
      }
    }
  }, 30_000);

  it('compares warmed paired requests and emits sanitized diagnostic summaries', async () => {
    let records: Record<string, unknown>[] = [];
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation((message, ...args) => {
      if (message === 'HTTP request completed') records.push(args[0] as Record<string, unknown>);
    });
    const report = [];
    try {
      const sample = async (mode: Mode, [key, path, actor, status]: Scenario) => {
        records = [];
        const call = request(apps[mode]!.getHttpServer()).get(path);
        const header = headers[actor];
        if (actor !== 'guest') {
          if (!header) throw new Error('Missing synthetic fixture credential');
          call.set(header[0], header[1]);
        }
        const start = performance.now();
        const response = await call.expect(status);
        const latency = performance.now() - start;
        if (key === 'profile-cookie' || key === 'profile-bearer-v1') {
          expect(response.body.id).toBe(ids.athlete);
        } else if (key === 'admin-session') {
          expect(response.body).toEqual({ id: ids.admin, role: 'ADMIN' });
        } else if (key === 'workouts-v1' || key === 'trainer-programs') {
          expect(response.body.data).toEqual([]);
        } else if (key === 'inbox-v1' || key === 'admin-inbox-v1') {
          expect(response.body).toEqual({ count: 0 });
        }
        const matching = records.filter(
          (row) => row.requestId === response.headers['x-request-id'],
        );
        expect(matching).toHaveLength(1);
        const row = matching[0]!;
        expect(row.statusCode).toBe(status);
        const calls = Number(row.databaseCallsStarted);
        expect(Number.isInteger(calls) && calls >= 0).toBe(true);
        expect(row.databaseCallsCompleted).toBe(calls);
        expect(row.databaseCallsFailed).toBe(0);
        if (status === 200 && actor !== 'guest') expect(calls).toBeGreaterThan(0);
        return {
          observation: { latency, calls, databaseMs: Number(row.databaseCallTotalMs) },
          response: comparable(response),
        };
      };

      for (const scenario of scenarios) {
        const observations: Record<Mode, Observation[]> = { baseline: [], rehearsal: [] };
        for (let attempt = 0; attempt < WARMUPS + SAMPLES; attempt++) {
          const order =
            attempt % 2 === 0
              ? (['baseline', 'rehearsal'] as const)
              : (['rehearsal', 'baseline'] as const);
          const first = await sample(order[0], scenario);
          const second = await sample(order[1], scenario);
          expect(second.response, scenario[0]).toEqual(first.response);
          if (attempt >= WARMUPS) {
            observations[order[0]].push(first.observation);
            observations[order[1]].push(second.observation);
          }
        }
        const baseline = summarizeMode(observations.baseline);
        const rehearsal = summarizeMode(observations.rehearsal);
        expect(rehearsal.databaseCalls.p50, scenario[0]).toBe(baseline.databaseCalls.p50);
        expect(rehearsal.databaseCalls.p95, scenario[0]).toBe(baseline.databaseCalls.p95);
        report.push({ scenario: scenario[0], status: scenario[3], baseline, rehearsal });
      }
    } finally {
      log.mockRestore();
    }
    expect(report).toHaveLength(scenarios.length);
    if (process.env.API_PERF_PROFILE_REPORT === '1' || process.env.AUTHZ_PERF_REPORT === '1') {
      console.info(
        'AUTHZ_PERF_REPORT ' +
          JSON.stringify({
            schemaVersion: 1,
            nodeVersion: process.version,
            postgresVersion,
            hostClass: process.env.CI === 'true' ? 'ci' : 'local',
            ...(/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '')
              ? { workflowSha: process.env.GITHUB_SHA }
              : {}),
            unexpectedResponses: 0,
            warmups: WARMUPS,
            samples: SAMPLES,
            concurrency: 1,
            fixture: 'minimal-three-accounts-v1',
            results: report,
          }),
      );
    }
  }, 90_000);
});
