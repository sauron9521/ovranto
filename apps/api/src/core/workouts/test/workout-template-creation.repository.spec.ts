import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { AccountCapabilitiesReader } from '#core/accounts/public-api';
import type { PrismaService } from '#infra/database/index';
import { WorkoutCreationRepository } from '../repositories/workout-creation.repository.js';
import { WorkoutsRepository } from '../repositories/workouts.repository.js';
import { WorkoutLifecycleRepository } from '../repositories/workout-lifecycle.repository.js';
import { WorkoutSetsRepository } from '../repositories/workout-sets.repository.js';
import { workoutSelect } from '../selects/workout.select.js';
import { ownedWorkoutReadWhere } from '../policies/workout-access.policy.js';

describe('Template workout creation transaction boundaries', () => {
  const tx = {
    workout: { findFirst: vi.fn(), findFirstOrThrow: vi.fn(), create: vi.fn() },
    workoutTemplate: { findFirst: vi.fn() },
    workoutTemplateShare: { findFirst: vi.fn() },
    workoutTemplateApplication: { create: vi.fn() },
    exercise: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = { $transaction: vi.fn() };
  const capabilities = { getAccountCapabilitiesForWrite: vi.fn() };
  const db = prisma as unknown as PrismaService;
  const accounts = capabilities as unknown as AccountCapabilitiesReader;
  const repository = new WorkoutsRepository(
    db,
    new WorkoutCreationRepository(db, accounts),
    new WorkoutLifecycleRepository(db, accounts),
    new WorkoutSetsRepository(db),
  );
  const athleteId = 'athlete';
  const trainerId = 'trainer';
  const idempotency = { key: 'template-key', fingerprint: 'a'.repeat(64) };
  const exerciseId = 'catalog';
  const exerciseRow = { id: exerciseId, source: 'GLOBAL', createdById: null, isArchived: false };
  const set = {
    id: 'source-set',
    setNumber: 1,
    setType: 'WORKING',
    plannedReps: 8,
    plannedWeightKg: '62.5',
    plannedDurationSeconds: null,
    plannedDistanceMeters: null,
    restSeconds: 0,
    targetRpe: null,
    targetRir: 0,
    notes: 'Set note',
  };
  const exercise = {
    id: 'source-exercise',
    exerciseId,
    exerciseNameSnapshot: 'Bench',
    exerciseTypeSnapshot: 'STRENGTH',
    sortOrder: 0,
    notes: 'Exercise note',
    sets: [set],
  };
  const template = {
    id: 'template',
    folderId: null,
    title: 'Reviewed workout',
    notes: 'Source note',
    sortOrder: 0,
    archivedAt: null,
    createdAt: new Date('2026-12-06T10:00:00Z'),
    updatedAt: new Date('2026-12-06T10:00:00Z'),
    exercises: [exercise],
  };
  function revision(value: unknown) {
    return createHash('sha256')
      .update(
        JSON.stringify(value, (_key, nested: unknown) =>
          nested && typeof nested === 'object' && !Array.isArray(nested)
            ? Object.fromEntries(
                Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
              )
            : nested,
        ),
      )
      .digest('hex');
  }
  const expectedRevision = revision(template);
  const own = { athleteId, templateId: template.id, expectedRevision, idempotency };
  const shared = { athleteId, shareId: 'share', expectedRevision, idempotency };
  const receipt = {
    id: shared.shareId,
    templateId: template.id,
    relationshipId: 'relationship',
    trainerId,
    athleteId,
    revision: expectedRevision,
    revokedAt: null,
    revokedById: null,
  };
  const workout = { id: 'workout' };
  const relationship = { id: receipt.relationshipId, trainerId, athleteId, status: 'ACTIVE' };
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    capabilities.getAccountCapabilitiesForWrite.mockImplementation(
      async (_tx: unknown, id: string) => ({
        athlete: true,
        trainer: id === trainerId,
        admin: false,
      }),
    );
    tx.workout.findFirst.mockResolvedValue(null);
    tx.workout.findFirstOrThrow.mockResolvedValue(workout);
    tx.workout.create.mockResolvedValue(workout);
    tx.workoutTemplate.findFirst.mockResolvedValue(template);
    tx.workoutTemplateShare.findFirst.mockResolvedValue(receipt);
    tx.exercise.findMany.mockResolvedValue([exerciseRow]);
    tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('FROM "exercises"')) return [exerciseRow];
      if (sql.includes('FROM "trainer_athletes"')) return [relationship];
      if (sql.includes('FROM "workout_template_shares"')) return [{ id: receipt.id }];
      throw new Error('Unexpected SQL');
    });
  });
  it.each(['own', 'shared'] as const)(
    'rejects current account denial before %s lookup or mutation',
    async (kind) => {
      capabilities.getAccountCapabilitiesForWrite.mockResolvedValue({
        athlete: false,
        trainer: false,
        admin: true,
      });
      const result =
        kind === 'own'
          ? repository.createFromTemplate(own)
          : repository.createFromSharedTemplate(shared);
      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.workout.findFirst).not.toHaveBeenCalled();
      expect(tx.workoutTemplateShare.findFirst).not.toHaveBeenCalled();
      expect(tx.workout.create).not.toHaveBeenCalled();
    },
  );
  it.each(['own', 'shared'] as const)(
    'reconciles a committed %s winner under the actor lock without reading source',
    async (kind) => {
      tx.workout.findFirst.mockResolvedValue({
        id: workout.id,
        idempotencyFingerprint: idempotency.fingerprint,
      });
      const result =
        kind === 'own'
          ? repository.createFromTemplate(own)
          : repository.createFromSharedTemplate(shared);
      await expect(result).resolves.toBe(workout);
      expect(tx.workout.findFirst).toHaveBeenCalledWith({
        where: { ...ownedWorkoutReadWhere(athleteId), idempotencyKey: idempotency.key },
        select: { id: true, idempotencyFingerprint: true },
      });
      expect(capabilities.getAccountCapabilitiesForWrite.mock.invocationCallOrder[0]).toBeLessThan(
        tx.workout.findFirst.mock.invocationCallOrder[0]!,
      );
      expect(tx.workout.findFirstOrThrow).toHaveBeenCalledWith({
        where: { ...ownedWorkoutReadWhere(athleteId), id: workout.id },
        select: workoutSelect,
      });
      expect(tx.workoutTemplate.findFirst).not.toHaveBeenCalled();
      expect(tx.workoutTemplateShare.findFirst).not.toHaveBeenCalled();
      expect(tx.workout.create).not.toHaveBeenCalled();
      expect(tx.workoutTemplateApplication.create).not.toHaveBeenCalled();
    },
  );
  it.each(['own', 'shared'] as const)(
    'rejects a different %s intent under an existing key',
    async (kind) => {
      tx.workout.findFirst.mockResolvedValue({
        id: workout.id,
        idempotencyFingerprint: 'different',
      });
      await expect(
        kind === 'own'
          ? repository.createFromTemplate(own)
          : repository.createFromSharedTemplate(shared),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.workout.findFirstOrThrow).not.toHaveBeenCalled();
      expect(tx.workout.create).not.toHaveBeenCalled();
    },
  );
  it.each(['own', 'shared'] as const)(
    'copies only planned snapshot values and fresh child identities for %s creation',
    async (kind) => {
      await expect(
        kind === 'own'
          ? repository.createFromTemplate(own)
          : repository.createFromSharedTemplate(shared),
      ).resolves.toBe(workout);
      const { id: _exerciseId, sets: _sets, exerciseId: catalogId, ...snapshot } = exercise;
      const { id: _setId, ...prescription } = set;
      expect(tx.workout.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          title: template.title,
          notes: template.notes,
          scheduledAt: null,
          idempotencyKey: idempotency.key,
          idempotencyFingerprint: idempotency.fingerprint,
          athlete: { connect: { id: athleteId } },
          createdBy: { connect: { id: athleteId } },
          exercises: {
            create: [
              {
                ...snapshot,
                exercise: { connect: { id: catalogId } },
                sets: { create: [prescription] },
              },
            ],
          },
        },
        select: workoutSelect,
      });
      expect(tx.$queryRaw.mock.invocationCallOrder.at(-1)).toBeLessThan(
        tx.workout.create.mock.invocationCallOrder[0]!,
      );
      if (kind === 'shared') {
        expect(tx.workoutTemplateApplication.create).toHaveBeenCalledExactlyOnceWith({
          data: { workoutId: workout.id, shareId: receipt.id },
        });
        expect(tx.workout.create.mock.invocationCallOrder[0]).toBeLessThan(
          tx.workoutTemplateApplication.create.mock.invocationCallOrder[0]!,
        );
        expect(capabilities.getAccountCapabilitiesForWrite).toHaveBeenCalledWith(
          tx,
          trainerId,
          'skip-locked',
        );
      } else expect(tx.workoutTemplateApplication.create).not.toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects stale or empty owned prescriptions and unavailable catalog without insert', async () => {
    await expect(
      repository.createFromTemplate({ ...own, expectedRevision: 'b'.repeat(64) }),
    ).rejects.toBeInstanceOf(ConflictException);
    const empty = { ...template, exercises: [] };
    tx.workoutTemplate.findFirst.mockResolvedValueOnce(empty);
    await expect(
      repository.createFromTemplate({ ...own, expectedRevision: revision(empty) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const noSets = { ...template, exercises: [{ ...exercise, sets: [] }] };
    tx.workoutTemplate.findFirst.mockResolvedValueOnce(noSets);
    await expect(
      repository.createFromTemplate({ ...own, expectedRevision: revision(noSets) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(repository.createFromTemplate(own)).rejects.toBeInstanceOf(BadRequestException);
    tx.$queryRaw.mockResolvedValueOnce([{ ...exerciseRow, isArchived: true }]);
    await expect(repository.createFromTemplate(own)).rejects.toBeInstanceOf(BadRequestException);
    tx.exercise.findMany.mockResolvedValueOnce([]);
    await expect(repository.createFromTemplate(own)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.workout.create).not.toHaveBeenCalled();
  });
  it('rejects a missing, stale or revoked shared source without inserting either row', async () => {
    tx.workoutTemplateShare.findFirst.mockResolvedValueOnce(null);
    await expect(repository.createFromSharedTemplate(shared)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      repository.createFromSharedTemplate({ ...shared, expectedRevision: 'b'.repeat(64) }),
    ).rejects.toBeInstanceOf(NotFoundException);
    tx.workoutTemplateShare.findFirst
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce(null);
    await expect(repository.createFromSharedTemplate(shared)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.workout.create).not.toHaveBeenCalled();
    expect(tx.workoutTemplateApplication.create).not.toHaveBeenCalled();
  });
  it('propagates an application audit failure from the same transaction instead of reporting a successful workout', async () => {
    const failure = new Error('audit write failed');
    tx.workoutTemplateApplication.create.mockRejectedValueOnce(failure);
    await expect(repository.createFromSharedTemplate(shared)).rejects.toBe(failure);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.workout.create).toHaveBeenCalledTimes(1);
    expect(tx.workoutTemplateApplication.create).toHaveBeenCalledTimes(1);
  });
});
