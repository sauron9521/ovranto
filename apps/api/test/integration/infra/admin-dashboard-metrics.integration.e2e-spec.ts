import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { ForbiddenException } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createRequestDatabaseTiming } from '../../../src/common/request-context/request-database-timing.js';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { AdminDashboardApiModule } from '../../../src/interfaces/admin/dashboard/admin-dashboard-api.module.js';
import { AdminDashboardMetricsService } from '../../../src/interfaces/admin/dashboard/admin-dashboard-metrics.service.js';
import { adminDashboardMetricsResponseSchema } from '../../../src/interfaces/admin/dashboard/admin-dashboard-metrics.response.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

const USERS = 100;
const WORKOUTS_PER_USER = 20;
const operator = { id: randomUUID(), role: 'ADMIN' as const };
const plainAdminId = randomUUID();
const athleteIds = Array.from({ length: USERS }, () => randomUUID());
const ids = [operator.id, plainAdminId, ...athleteIds];

describe('Admin dashboard composition (real Nest providers and PostgreSQL, no HTTP)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: AdminDashboardMetricsService;
  const priorAllowlist = process.env.SUPERADMIN_USER_IDS;

  beforeAll(async () => {
    useTestDatabase();
    process.env.SUPERADMIN_USER_IDS = operator.id;
    moduleRef = await Test.createTestingModule({
      imports: [
        await ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        AdminDashboardApiModule,
      ],
    }).compile();
    moduleRef.get(ConfigService).set('SUPERADMIN_USER_IDS', operator.id);
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(AdminDashboardMetricsService);
    await prisma.user.createMany({
      data: [operator.id, plainAdminId].map((id) => ({
        id,
        role: 'ADMIN' as const,
        email: `dashboard-${id}@example.test`,
        passwordHash: 'synthetic-fixture',
        createdAt: new Date(Date.now() - 90 * 86_400_000),
      })),
    });
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.workout.deleteMany({ where: { athleteId: { in: athleteIds } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await moduleRef?.close();
      if (priorAllowlist === undefined) delete process.env.SUPERADMIN_USER_IDS;
      else process.env.SUPERADMIN_USER_IDS = priorAllowlist;
    }
  }, 20_000);

  async function measuredRead() {
    const timing = createRequestDatabaseTiming();
    const start = performance.now();
    const result = await timing.run(() => service.read(operator));
    const stats = timing.finish();
    expect(stats.databaseCallsStarted).toBe(stats.databaseCallsCompleted);
    expect(stats.databaseCallsFailed).toBe(0);
    expect(stats.databaseCallsStarted).toBeGreaterThanOrEqual(3);
    expect(adminDashboardMetricsResponseSchema.parse(result)).toEqual(result);
    return { result, stats, elapsedMs: Math.round((performance.now() - start) * 100) / 100 };
  }

  it('resolves actual module providers and returns aggregate-only counts during concurrent reads', async () => {
    const before = (await measuredRead()).result;
    const time = new Date(Date.now() - 60 * 60 * 1000);
    await prisma.user.createMany({
      data: athleteIds.map((id, i) => ({
        id,
        email: `dashboard-${id}@example.test`,
        passwordHash: 'synthetic-fixture',
        createdAt: time,
        role: 'ATHLETE' as const,
        status: i % 5 === 0 ? ('SUSPENDED' as const) : ('ACTIVE' as const),
        deletedAt: i % 10 === 0 ? time : null,
      })),
    });
    const statuses = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
    for (let offset = 0; offset < USERS; offset += 25) {
      await prisma.workout.createMany({
        data: athleteIds.slice(offset, offset + 25).flatMap((id) =>
          Array.from({ length: WORKOUTS_PER_USER }, (_, j) => {
            const status = statuses[j % statuses.length]!;
            return {
              athleteId: id,
              createdById: id,
              title: 'Synthetic dashboard workout',
              status,
              createdAt: time,
              completedAt: status === 'COMPLETED' ? time : null,
            };
          }),
        ),
      });
    }
    const expected = {
      registrations: {
        total: before.registrations.total + 90,
        active: before.registrations.active + 80,
        suspended: before.registrations.suspended + 10,
      },
      workouts: {
        created: {
          total: before.workouts.created.total + 1800,
          planned: before.workouts.created.planned + 450,
          inProgress: before.workouts.created.inProgress + 450,
          completed: before.workouts.created.completed + 450,
          cancelled: before.workouts.created.cancelled + 450,
        },
        completedDuringWindow: before.workouts.completedDuringWindow + 450,
      },
      workoutParticipants: {
        last24Hours: before.workoutParticipants.last24Hours + 90,
        last7Days: before.workoutParticipants.last7Days + 90,
        last30Days: before.workoutParticipants.last30Days + 90,
      },
    };
    const serial = await measuredRead();
    const parallel = await Promise.all(Array.from({ length: 4 }, () => measuredRead()));
    for (const sample of [serial, ...parallel]) {
      expect(sample.result).toMatchObject(expected);
      expect(
        Date.parse(sample.result.window.toExclusive) - Date.parse(sample.result.window.from),
      ).toBe(30 * 86_400_000);
      expect(JSON.stringify(sample.result)).not.toContain('example.test');
    }
    if (process.env.API_PERF_EXPLAIN_REPORT === '1') {
      // No SQL, bind values, principal IDs or returned aggregates in the report.
      console.info(
        'ADMIN_DASHBOARD_SERVICE_PROFILE ' +
          JSON.stringify({
            fixtureAccounts: USERS,
            fixtureWorkouts: USERS * WORKOUTS_PER_USER,
            serial: { elapsedMs: serial.elapsedMs, ...serial.stats },
            concurrent: parallel.map(({ elapsedMs, stats }) => ({ elapsedMs, ...stats })),
          }),
      );
    }
  }, 30_000);

  it('denies unauthorized and stale operators with the real feature readers', async () => {
    await expect(service.read({ id: plainAdminId, role: 'ADMIN' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.read({ id: operator.id, role: 'ATHLETE' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await prisma.user.update({ where: { id: operator.id }, data: { status: 'SUSPENDED' } });
    try {
      await expect(service.read(operator)).rejects.toBeInstanceOf(ForbiddenException);
    } finally {
      await prisma.user.update({ where: { id: operator.id }, data: { status: 'ACTIVE' } });
    }
  });
});
