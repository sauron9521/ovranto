import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import type { AccountCapabilitiesReader } from '#core/accounts/public-api';
import type { Prisma } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import { WorkoutQueriesRepository } from '../repositories/workout-queries.repository.js';
import type { WorkoutsRepository } from '../repositories/workouts.repository.js';
import { AdminWorkoutMetricsService } from '../services/admin-workout-metrics.service.js';

const operator = { id: '11111111-1111-4111-8111-111111111111', role: 'ADMIN' as const };
const end = new Date('2026-12-10T12:30:00.000Z');
const start = new Date('2026-11-10T12:30:00.000Z');

function setup() {
  const tx = {
    workout: { groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  const client = tx as unknown as Prisma.TransactionClient;
  const prisma = {
    $transaction: vi.fn(
      (work: (tx: Prisma.TransactionClient) => Promise<unknown>, _options: unknown) => work(client),
    ),
  };
  const repository = new WorkoutQueriesRepository(prisma as unknown as PrismaService);
  const capabilities = {
    getAccountCapabilitiesForWrite: vi
      .fn()
      .mockResolvedValue({ admin: true, athlete: false, trainer: false }),
  };
  const service = new AdminWorkoutMetricsService(
    repository as WorkoutsRepository,
    prisma as unknown as PrismaService,
    new ConfigService({ SUPERADMIN_USER_IDS: operator.id }),
    capabilities as unknown as AccountCapabilitiesReader,
  );
  return { tx, client, prisma, repository, capabilities, service };
}

describe('Admin workout metrics aggregate', () => {
  it('separates the created cohort from completions during the same half-open period', async () => {
    const { repository, tx, client } = setup();
    tx.workout.groupBy.mockResolvedValue([
      { status: 'COMPLETED', _count: { _all: 2 } },
      { status: 'PLANNED', _count: { _all: 4 } },
      { status: 'CANCELLED', _count: { _all: 1 } },
    ]);
    tx.workout.count.mockResolvedValue(5);
    const range = { gte: start, lt: end };
    expect(await repository.readAdminWorkoutMetrics(client, end)).toEqual({
      window: { from: start.toISOString(), toExclusive: end.toISOString() },
      created: { total: 7, planned: 4, inProgress: 0, completed: 2, cancelled: 1 },
      completedDuringWindow: 5,
    });
    expect(tx.workout.groupBy).toHaveBeenCalledExactlyOnceWith({
      by: ['status'],
      where: { athlete: { deletedAt: null }, createdAt: range },
      _count: { _all: true },
    });
    expect(tx.workout.count).toHaveBeenCalledExactlyOnceWith({
      where: { athlete: { deletedAt: null }, status: 'COMPLETED', completedAt: range },
    });
  });

  it('returns zeros only for successful empty aggregates', async () => {
    const { repository, tx, client } = setup();
    expect(await repository.readAdminWorkoutMetrics(client, end)).toMatchObject({
      created: { total: 0, planned: 0, inProgress: 0, completed: 0, cancelled: 0 },
      completedDuringWindow: 0,
    });
    tx.workout.count.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(repository.readAdminWorkoutMetrics(client, end)).rejects.toThrow(
      'database unavailable',
    );
  });

  it('rejects invalid time before reading persistence', async () => {
    const { repository, tx, client } = setup();
    await expect(repository.readAdminWorkoutMetrics(client, new Date(NaN))).rejects.toThrow(
      'Invalid workout metrics time',
    );
    expect(tx.workout.groupBy).not.toHaveBeenCalled();
    expect(tx.workout.count).not.toHaveBeenCalled();
  });

  it('uses the current Accounts authority and one bounded snapshot transaction', async () => {
    const { service, capabilities, prisma, tx, client } = setup();
    await service.read(operator);
    expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
      maxWait: 5000,
      timeout: 5000,
    });
    expect(capabilities.getAccountCapabilitiesForWrite).toHaveBeenCalledExactlyOnceWith(
      client,
      operator.id,
    );
    expect(capabilities.getAccountCapabilitiesForWrite.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workout.groupBy.mock.invocationCallOrder[0]!,
    );
  });

  it('denies unallowlisted or non-admin actors before any database access', async () => {
    const { service, prisma } = setup();
    for (const actor of [
      { ...operator, id: 'other' },
      { ...operator, role: 'ATHLETE' as const },
      { ...operator, role: 'TRAINER' as const },
    ]) {
      await expect(service.read(actor)).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('denies missing, suspended, or stale operators before the aggregate', async () => {
    const { service, capabilities, tx } = setup();
    capabilities.getAccountCapabilitiesForWrite.mockRejectedValueOnce(new NotFoundException());
    await expect(service.read(operator)).rejects.toBeInstanceOf(ForbiddenException);
    capabilities.getAccountCapabilitiesForWrite.mockResolvedValueOnce({ admin: false });
    await expect(service.read(operator)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.workout.groupBy).not.toHaveBeenCalled();
    expect(tx.workout.count).not.toHaveBeenCalled();
  });
});
