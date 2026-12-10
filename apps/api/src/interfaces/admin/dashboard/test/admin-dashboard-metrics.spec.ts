import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { AccountsModule } from '#core/accounts/accounts.module';
import { AdminUsersReadService } from '#core/accounts/public-api';
import { WorkoutsModule } from '#core/workouts/workouts.module';
import { AdminWorkoutMetricsService } from '#core/workouts/public-api';
import { AdminAccountsApiModule } from '../../accounts/admin-accounts-api.module.js';
import { AdminDashboardApiModule } from '../admin-dashboard-api.module.js';
import { AdminDashboardMetricsService } from '../admin-dashboard-metrics.service.js';
import { adminDashboardMetricsResponseSchema } from '../admin-dashboard-metrics.response.js';

const actor = { id: 'operator', role: 'ADMIN' as const };
const windowFor = (time: Date) => ({
  from: new Date(time.getTime() - 30 * 86_400_000).toISOString(),
  toExclusive: time.toISOString(),
});

function setup() {
  const accounts = {
    readRegistrationMetrics: vi.fn(async (_actor: typeof actor, time: Date) => ({
      window: windowFor(time),
      registrations: 3,
      activeRegistrations: 2,
      suspendedRegistrations: 1,
      email: 'unexpected-fixture@example.test',
    })),
  };
  const workouts = {
    read: vi.fn(async (_actor: typeof actor, time: Date) => ({
      window: windowFor(time),
      created: {
        total: 4,
        planned: 1,
        inProgress: 1,
        completed: 1,
        cancelled: 1,
        athleteId: 'unexpected',
      },
      completedDuringWindow: 5,
      workoutParticipants: { last24Hours: 1, last7Days: 2, last30Days: 3 },
    })),
  };
  const service = new AdminDashboardMetricsService(accounts as never, workouts as never);
  return { accounts, workouts, service };
}

describe('internal Admin dashboard composition', () => {
  it('composes sequential reads with one reference time and returns only aggregate fields', async () => {
    const { accounts, workouts, service } = setup();
    const result = await service.read(actor);
    const time = accounts.readRegistrationMetrics.mock.calls[0]![1];
    expect(accounts.readRegistrationMetrics).toHaveBeenCalledExactlyOnceWith(actor, time);
    expect(workouts.read).toHaveBeenCalledExactlyOnceWith(actor, time);
    expect(accounts.readRegistrationMetrics.mock.invocationCallOrder[0]).toBeLessThan(
      workouts.read.mock.invocationCallOrder[0]!,
    );
    expect(result).toEqual({
      window: windowFor(time),
      registrations: { total: 3, active: 2, suspended: 1 },
      workouts: {
        created: { total: 4, planned: 1, inProgress: 1, completed: 1, cancelled: 1 },
        completedDuringWindow: 5,
      },
      workoutParticipants: { last24Hours: 1, last7Days: 2, last30Days: 3 },
    });
  });

  it('does not read workouts if the first feature denies access', async () => {
    const { accounts, workouts, service } = setup();
    accounts.readRegistrationMetrics.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.read(actor)).rejects.toBeInstanceOf(ForbiddenException);
    expect(workouts.read).not.toHaveBeenCalled();
  });

  it('does not return partial metrics if the second read fails', async () => {
    const { workouts, service } = setup();
    workouts.read.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.read(actor)).rejects.toBeInstanceOf(ForbiddenException);
    workouts.read.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service.read(actor)).rejects.toThrow('database unavailable');
  });

  it('rejects invalid counts before reading the second feature', async () => {
    const { accounts, workouts, service } = setup();
    accounts.readRegistrationMetrics.mockImplementationOnce(async (_actor, time) => ({
      window: windowFor(time),
      registrations: -1,
      activeRegistrations: 0,
      suspendedRegistrations: 0,
      email: 'fixture',
    }));
    await expect(service.read(actor)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(workouts.read).not.toHaveBeenCalled();
  });

  it('rejects inconsistent intervals and counts rather than inventing zero values', async () => {
    const { workouts, service } = setup();
    const original = workouts.read.getMockImplementation()!;
    workouts.read.mockImplementationOnce(async (a, time) => ({
      ...(await original(a, time)),
      window: windowFor(new Date(time.getTime() - 1)),
    }));
    await expect(service.read(actor)).rejects.toBeInstanceOf(ServiceUnavailableException);
    workouts.read.mockImplementationOnce(async (a, time) => ({
      ...(await original(a, time)),
      workoutParticipants: { last24Hours: 3, last7Days: 2, last30Days: 3 },
    }));
    await expect(service.read(actor)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('registers the adapter through feature module exports without owning a controller', async () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AdminDashboardApiModule)).toEqual([
      AccountsModule,
      WorkoutsModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, AccountsModule)).toContain(
      AdminUsersReadService,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, WorkoutsModule)).toContain(
      AdminWorkoutMetricsService,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AdminDashboardApiModule)).toEqual([]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AdminAccountsApiModule)).toContain(
      AdminDashboardApiModule,
    );
    const { accounts, workouts } = setup();
    const module = await Test.createTestingModule({
      providers: [
        AdminDashboardMetricsService,
        { provide: AdminUsersReadService, useValue: accounts },
        { provide: AdminWorkoutMetricsService, useValue: workouts },
      ],
    }).compile();
    try {
      expect(await module.get(AdminDashboardMetricsService).read(actor)).toMatchObject({
        registrations: { total: 3 },
      });
    } finally {
      await module.close();
    }
  });
});

describe('candidate dashboard response contract', () => {
  it('accepts the actual aggregate projection and rejects unknown nested fields or invalid counts', async () => {
    const result = await setup().service.read(actor);
    expect(adminDashboardMetricsResponseSchema.parse(result)).toEqual(result);
    expect(
      adminDashboardMetricsResponseSchema.safeParse({ ...result, email: 'unexpected' }).success,
    ).toBe(false);
    expect(
      adminDashboardMetricsResponseSchema.safeParse({
        ...result,
        registrations: { ...result.registrations, active: -1 },
      }).success,
    ).toBe(false);
    expect(
      adminDashboardMetricsResponseSchema.safeParse({
        ...result,
        workouts: {
          ...result.workouts,
          created: { ...result.workouts.created, athleteId: 'unexpected' },
        },
      }).success,
    ).toBe(false);
    expect(
      adminDashboardMetricsResponseSchema.safeParse({
        ...result,
        workoutParticipants: {
          ...result.workoutParticipants,
          last30Days: Number.MAX_SAFE_INTEGER + 1,
        },
      }).success,
    ).toBe(false);
    expect(
      adminDashboardMetricsResponseSchema.safeParse({
        ...result,
        window: { from: 'invalid', toExclusive: result.window.toExclusive },
      }).success,
    ).toBe(false);
  });
});
