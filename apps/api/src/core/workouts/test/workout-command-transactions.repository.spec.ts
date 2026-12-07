import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountCapabilitiesReader } from '#core/accounts/public-api';
import { Prisma } from '#prisma/client';
import { WorkoutSetStateChanged } from '../application/workout-set-result.js';
import { WorkoutCompletionStateChanged } from '../application/workout-completion.js';
import { PrismaService } from '#infra/database/index';
import { workoutSelect, workoutSetSelect } from '../selects/workout.select.js';
import { WorkoutLifecycleRepository } from '../repositories/workout-lifecycle.repository.js';
import { WorkoutSetsRepository } from '../repositories/workout-sets.repository.js';

describe('Workout command repository transaction boundaries', () => {
  const tx = {
    $queryRaw: vi.fn(),
    workoutSet: { update: vi.fn(), findMany: vi.fn() },
    workout: { update: vi.fn() },
  };
  const prisma = { $transaction: vi.fn() };
  const setsRepository = new WorkoutSetsRepository(prisma as unknown as PrismaService);
  const capabilities = { getAccountCapabilitiesForWrite: vi.fn() };
  const lifecycleRepository = new WorkoutLifecycleRepository(
    prisma as unknown as PrismaService,
    capabilities as unknown as AccountCapabilitiesReader,
  );

  const authorize = vi.fn(async () => {});
  const setChanges = {
    status: 'COMPLETED' as const,
    completedAt: new Date('2030-01-01T10:00:00Z'),
  };

  const context = {
    workoutId: 'workout-1',
    athleteId: 'athlete-1',
    authorize,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    capabilities.getAccountCapabilitiesForWrite.mockResolvedValue({
      athlete: true,
      trainer: false,
      admin: false,
    });
    prisma.$transaction.mockImplementation(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
  });

  it('locks the parent workout before updating an in-progress set', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.update.mockResolvedValue({ id: 'set-1', status: 'COMPLETED' });
    const data = setChanges;

    await expect(setsRepository.updateSet('set-1', data, context)).resolves.toEqual({
      id: 'set-1',
      status: 'COMPLETED',
    });

    expect(authorize).toHaveBeenCalledExactlyOnceWith(tx);
    expect(tx.workoutSet.update).toHaveBeenCalledWith({
      where: { id: 'set-1' },
      data,
      select: workoutSetSelect,
    });
    const scopedLock = tx.$queryRaw.mock.calls[0]?.[0].join('?');
    expect(scopedLock).toContain('FOR UPDATE OF w');
    expect(scopedLock).toContain('w."id" = ?');
    expect(scopedLock).toContain('w."athlete_id" = ?');
    expect(tx.$queryRaw.mock.calls[0]?.slice(1)).toEqual([
      'set-1',
      context.workoutId,
      context.athleteId,
    ]);
    expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0]!,
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workoutSet.update.mock.invocationCallOrder[0]!,
    );
  });

  it('includes revision zero in the atomic predicate and never writes the caller revision', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.update.mockResolvedValue({ id: 'set-1', revision: 1 });
    await expect(
      setsRepository.updateSet('set-1', setChanges, { ...context, expectedRevision: 0 }),
    ).resolves.toEqual({ id: 'set-1', revision: 1 });
    expect(tx.workoutSet.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'set-1', revision: 0 },
      data: setChanges,
      select: workoutSetSelect,
    });
  });

  it('does not lock or write a set after the account callback denies', async () => {
    const denied = new Error('Athlete capability revoked');
    authorize.mockRejectedValueOnce(denied);

    await expect(setsRepository.updateSet('set-1', setChanges, context)).rejects.toBe(denied);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.workoutSet.update).not.toHaveBeenCalled();
  });

  it('does not update sets when their parent is not in progress', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'COMPLETED' }]);

    await expect(setsRepository.updateSet('set-1', setChanges, context)).resolves.toBeNull();
    expect(tx.workoutSet.update).not.toHaveBeenCalled();
  });

  it('translates a stale set write into a typed conflict', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Record missing', {
        code: 'P2025',
        clientVersion: '7.10.1',
      }),
    );

    await expect(setsRepository.updateSet('set-1', setChanges, context)).rejects.toBeInstanceOf(
      WorkoutSetStateChanged,
    );
  });

  it('preserves unrelated set transaction errors', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('Transaction conflict', {
      code: 'P2034',
      clientVersion: '7.10.1',
    });
    prisma.$transaction.mockRejectedValueOnce(error);

    await expect(setsRepository.updateSet('set-1', setChanges, context)).rejects.toBe(error);
  });

  it('does not take the workout lock or write when the current athlete is denied', async () => {
    capabilities.getAccountCapabilitiesForWrite.mockResolvedValue({
      athlete: false,
      trainer: false,
      admin: true,
    });
    await expect(
      lifecycleRepository.completeWorkout({
        id: 'workout-1',
        athleteId: 'athlete-1',
        completedAt: new Date(),
      }),
    ).rejects.toThrow('Only athletes');
    expect(capabilities.getAccountCapabilitiesForWrite).toHaveBeenCalledExactlyOnceWith(
      tx,
      'athlete-1',
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.workout.update).not.toHaveBeenCalled();
  });

  it('translates a stale completion write into a typed conflict', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.findMany.mockResolvedValue([{ status: 'COMPLETED' }]);
    tx.workout.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Record missing', {
        code: 'P2025',
        clientVersion: '7.10.1',
      }),
    );

    await expect(
      lifecycleRepository.completeWorkout({
        id: 'workout-1',
        athleteId: 'athlete-1',
        completedAt: new Date('2030-01-01T10:00:00Z'),
      }),
    ).rejects.toBeInstanceOf(WorkoutCompletionStateChanged);
  });

  it('preserves unrelated completion transaction errors', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('Transaction conflict', {
      code: 'P2034',
      clientVersion: '7.10.1',
    });
    prisma.$transaction.mockRejectedValueOnce(error);

    await expect(
      lifecycleRepository.completeWorkout({
        id: 'workout-1',
        athleteId: 'athlete-1',
        completedAt: new Date('2030-01-01T10:00:00Z'),
      }),
    ).rejects.toBe(error);
  });

  it('refuses completion while a set is pending after acquiring the parent lock', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.findMany.mockResolvedValue([{ status: 'COMPLETED' }, { status: 'PENDING' }]);

    await expect(
      lifecycleRepository.completeWorkout({
        id: 'workout-1',
        athleteId: 'athlete-1',
        completedAt: new Date('2030-01-01T10:00:00Z'),
      }),
    ).resolves.toEqual({ status: 'INVALID_SETS' });

    expect(tx.workout.update).not.toHaveBeenCalled();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workoutSet.findMany.mock.invocationCallOrder[0]!,
    );
  });

  it('completes only after rereading processed sets under the lock', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.findMany.mockResolvedValue([{ status: 'COMPLETED' }]);
    tx.workout.update.mockResolvedValue({ id: 'workout-1', status: 'COMPLETED' });
    const completedAt = new Date('2030-01-01T10:00:00Z');

    await expect(
      lifecycleRepository.completeWorkout({
        id: 'workout-1',
        athleteId: 'athlete-1',
        completedAt,
      }),
    ).resolves.toMatchObject({
      status: 'COMPLETED',
      workout: { id: 'workout-1', status: 'COMPLETED' },
    });

    expect(tx.workout.update).toHaveBeenCalledWith({
      where: { id: 'workout-1', athleteId: 'athlete-1', status: 'IN_PROGRESS' },
      data: { status: 'COMPLETED', completedAt },
      select: workoutSelect,
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workoutSet.findMany.mock.invocationCallOrder[0]!,
    );
    expect(tx.workoutSet.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workout.update.mock.invocationCallOrder[0]!,
    );
  });
  it('refuses set updates when the parent workout row no longer exists', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(setsRepository.updateSet('set-1', setChanges, context)).resolves.toBeNull();

    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.workoutSet.update).not.toHaveBeenCalled();
  });

  it('refuses completion when the workout is missing or already completed', async () => {
    const completedAt = new Date('2030-01-01T10:00:00Z');

    for (const lockedRows of [[], [{ id: 'workout-1', status: 'COMPLETED' }]]) {
      vi.resetAllMocks();
      capabilities.getAccountCapabilitiesForWrite.mockResolvedValue({
        athlete: true,
        trainer: false,
        admin: false,
      });
      tx.$queryRaw.mockResolvedValue(lockedRows);
      prisma.$transaction.mockImplementation(
        async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      );

      await expect(
        lifecycleRepository.completeWorkout({
          id: 'workout-1',
          athleteId: 'athlete-1',
          completedAt,
        }),
      ).resolves.toEqual({ status: 'NOT_IN_PROGRESS' });

      expect(tx.workoutSet.findMany).not.toHaveBeenCalled();
      expect(tx.workout.update).not.toHaveBeenCalled();
    }
  });

  it.each([
    { label: 'no sets', sets: [] },
    { label: 'all sets skipped', sets: [{ status: 'SKIPPED' }] },
    { label: 'pending sets without completion', sets: [{ status: 'PENDING' }] },
  ])('refuses completion of $label after the parent lock', async ({ sets }) => {
    tx.$queryRaw.mockResolvedValue([{ id: 'workout-1', status: 'IN_PROGRESS' }]);
    tx.workoutSet.findMany.mockResolvedValue(sets);

    await expect(
      lifecycleRepository.completeWorkout({
        id: 'workout-1',
        athleteId: 'athlete-1',
        completedAt: new Date('2030-01-01T10:00:00Z'),
      }),
    ).resolves.toEqual({ status: 'INVALID_SETS' });

    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.workoutSet.findMany).toHaveBeenCalledOnce();
    expect(tx.workout.update).not.toHaveBeenCalled();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workoutSet.findMany.mock.invocationCallOrder[0]!,
    );
  });
});
