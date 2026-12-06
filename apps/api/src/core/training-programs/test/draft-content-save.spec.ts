import { BadRequestException } from '@nestjs/common';
import { DraftVersionStateChanged } from '../application/draft-version-update.js';
import {
  saveTrainingProgramDraftSchema,
  type SaveTrainingProgramDraftDto,
} from '../dto/save-training-program-draft.dto.js';
import { draftContentRevision } from '../policies/draft-content-revision.js';
import { TrainingProgramVersionRepository } from '../repositories/training-program-version.repository.js';
import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const workoutId = uuid(1),
  exerciseId = uuid(2),
  setId = uuid(3);
const current = {
  id: uuid(4),
  programId: uuid(5),
  status: 'DRAFT',
  title: 'Original',
  durationWeeks: 4,
  updatedAt: new Date('2026-12-06T10:00:00Z'),
  workouts: [
    {
      id: workoutId,
      weekNumber: 3,
      dayNumber: 1,
      title: 'Day',
      notes: null,
      exercises: [
        {
          id: exerciseId,
          sortOrder: 0,
          notes: null,
          sets: [{ id: setId, setNumber: 1, plannedReps: 5, notes: null }],
        },
      ],
    },
  ],
};
const revision = (value: unknown) => draftContentRevision(value as TrainingProgramVersionPayload);
const changes: SaveTrainingProgramDraftDto['changes'] = [
  { kind: 'metadata', values: { title: 'New title', description: '' } },
  { kind: 'workout', workoutId, values: { title: 'New day', notes: 'Day notes' } },
  { kind: 'exercise', workoutId, exerciseId, values: { notes: ' ' } },
  {
    kind: 'set',
    workoutId,
    exerciseId,
    setId,
    values: { plannedReps: 8, plannedWeightKg: 62.5, restSeconds: 0, targetRir: 0, notes: null },
  },
];

describe('draft content revision and atomic save', () => {
  const gate = { assertTrainerCapabilityForWrite: vi.fn() };
  const tx = {
    $queryRaw: vi.fn(),
    trainingProgramVersion: { findUnique: vi.fn(), update: vi.fn() },
    trainingProgramWorkout: { update: vi.fn(), create: vi.fn(), delete: vi.fn() },
    trainingProgramExercise: { update: vi.fn(), create: vi.fn(), delete: vi.fn() },
    trainingProgramSet: { update: vi.fn(), create: vi.fn(), delete: vi.fn() },
  };
  const prisma = { $transaction: vi.fn() };
  let repo: TrainingProgramVersionRepository;
  const catalogId = uuid(10);
  const snapshots = new Map([
    [catalogId, { id: catalogId, name: 'Bench press', exerciseType: 'STRENGTH' as const }],
  ]);
  const save = (input: SaveTrainingProgramDraftDto) =>
    repo.saveDraftContent(current.programId, current.id, 'trainer', input, snapshots);
  const noWrites = () => {
    for (const model of [
      tx.trainingProgramVersion,
      tx.trainingProgramWorkout,
      tx.trainingProgramExercise,
      tx.trainingProgramSet,
    ])
      for (const [name, method] of Object.entries(model))
        if (name !== 'findUnique') expect(method).not.toHaveBeenCalled();
  };
  beforeEach(() => {
    vi.resetAllMocks();
    repo = new TrainingProgramVersionRepository(prisma as never, gate);
    prisma.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.$queryRaw.mockResolvedValue([{ id: current.id }]);
    tx.trainingProgramVersion.findUnique.mockResolvedValue(current);
    tx.trainingProgramVersion.update.mockResolvedValue(current);
  });
  it('hashes the complete ordered snapshot independent of object key ordering', () => {
    expect(revision(current)).toMatch(/^[a-f0-9]{64}$/);
    expect(revision(Object.fromEntries(Object.entries(current).reverse()))).toBe(revision(current));
    expect(
      revision({
        ...current,
        workouts: [{ ...current.workouts[0], notes: 'Changed at the same millisecond' }],
      }),
    ).not.toBe(revision(current));
  });
  it('validates the bounded strict contract and rejects empty, invalid and structural mutations', () => {
    expect(
      saveTrainingProgramDraftSchema.safeParse({ expectedRevision: revision(current), changes })
        .success,
    ).toBe(true);
    for (const input of [
      { expectedRevision: 'stale', changes },
      { expectedRevision: revision(current), changes: [] },
      { expectedRevision: revision(current), changes: Array(51).fill(changes[0]) },
      {
        expectedRevision: revision(current),
        changes: [{ kind: 'workout', workoutId, values: { weekNumber: 1 } }],
      },
      {
        expectedRevision: revision(current),
        changes: [
          { kind: 'set', workoutId, exerciseId, setId, values: { plannedWeightKg: 1.001 } },
        ],
      },
      { expectedRevision: revision(current), changes: [{ kind: 'metadata', values: {} }] },
    ])
      expect(saveTrainingProgramDraftSchema.safeParse(input).success).toBe(false);
  });
  it('locks the grant and version before reading and applies all scoped updates in a single transaction', async () => {
    await expect(save({ expectedRevision: revision(current), changes })).resolves.toBe(current);
    expect(gate.assertTrainerCapabilityForWrite).toHaveBeenCalledExactlyOnceWith(tx, 'trainer');
    expect(gate.assertTrainerCapabilityForWrite.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0]!,
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.trainingProgramVersion.findUnique.mock.invocationCallOrder[0]!,
    );
    expect(tx.trainingProgramVersion.update).toHaveBeenNthCalledWith(1, {
      where: { id: current.id },
      data: { title: 'New title', description: null },
    });
    expect(tx.trainingProgramWorkout.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: workoutId, versionId: current.id },
      data: { title: 'New day', notes: 'Day notes' },
    });
    expect(tx.trainingProgramExercise.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: exerciseId, workoutId },
      data: { notes: null },
    });
    expect(tx.trainingProgramSet.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: setId, programExerciseId: exerciseId },
      data: { plannedReps: 8, plannedWeightKg: 62.5, restSeconds: 0, targetRir: 0, notes: null },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('rejects a stale revision before writes even with the same updatedAt', async () => {
    tx.trainingProgramVersion.findUnique.mockResolvedValue({
      ...current,
      title: 'Concurrent change',
    });
    await expect(save({ expectedRevision: revision(current), changes })).rejects.toBeInstanceOf(
      DraftVersionStateChanged,
    );
    noWrites();
  });
  it('does not read or write after the owned editable lock fails', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(save({ expectedRevision: revision(current), changes })).rejects.toBeInstanceOf(
      DraftVersionStateChanged,
    );
    expect(tx.trainingProgramVersion.findUnique).not.toHaveBeenCalled();
    noWrites();
  });
  it.each([
    { kind: 'workout', workoutId: uuid(99), values: { notes: 'x' } },
    { kind: 'exercise', workoutId, exerciseId: uuid(99), values: { notes: 'x' } },
    { kind: 'set', workoutId, exerciseId, setId: uuid(99), values: { plannedReps: 6 } },
  ] as SaveTrainingProgramDraftDto['changes'])(
    'rejects foreign target before any earlier operation %j',
    async (change) => {
      await expect(
        save({ expectedRevision: revision(current), changes: [changes[0]!, change] }),
      ).rejects.toBeInstanceOf(DraftVersionStateChanged);
      noWrites();
    },
  );
  it.each([
    { batch: [changes[0]!, changes[0]!] },
    { batch: [{ kind: 'metadata', values: { durationWeeks: 2 } }] },
  ] as { batch: SaveTrainingProgramDraftDto['changes'] }[])(
    'rejects duplicate targets and invalid duration %#',
    async ({ batch }) => {
      await expect(
        save({ expectedRevision: revision(current), changes: batch }),
      ).rejects.toBeInstanceOf(BadRequestException);
      noWrites();
    },
  );
  it('never acquires a version lock after capability revocation', async () => {
    gate.assertTrainerCapabilityForWrite.mockRejectedValue(new Error('revoked'));
    await expect(save({ expectedRevision: revision(current), changes })).rejects.toThrow('revoked');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    noWrites();
  });
  it('propagates a late write failure from the transaction rather than returning partial success', async () => {
    tx.trainingProgramSet.update.mockRejectedValue(new Error('database write failed'));
    await expect(save({ expectedRevision: revision(current), changes })).rejects.toThrow(
      'database write failed',
    );
    expect(tx.trainingProgramVersion.update).toHaveBeenCalledTimes(1);
  });
  it('creates a dependent day, exercise and set with reserved IDs and server snapshots', async () => {
    const batch: SaveTrainingProgramDraftDto['changes'] = [
      {
        kind: 'create-workout',
        workoutId: uuid(11),
        values: { title: 'New day', weekNumber: 1, dayNumber: 2 },
      },
      {
        kind: 'create-exercise',
        workoutId: uuid(11),
        exerciseId: uuid(12),
        values: { exerciseId: catalogId, notes: ' new ' },
      },
      {
        kind: 'create-set',
        workoutId: uuid(11),
        exerciseId: uuid(12),
        setId: uuid(13),
        values: { plannedReps: 10, restSeconds: 0 },
      },
      { kind: 'move-workout', workoutId: workoutId, values: { weekNumber: 2, dayNumber: 1 } },
      { kind: 'metadata', values: { durationWeeks: 2 } },
    ];
    expect(
      saveTrainingProgramDraftSchema.safeParse({
        expectedRevision: revision(current),
        changes: batch,
      }).success,
    ).toBe(true);
    await save({ expectedRevision: revision(current), changes: batch });
    expect(tx.trainingProgramWorkout.create).toHaveBeenCalledExactlyOnceWith({
      data: { id: uuid(11), versionId: current.id, title: 'New day', weekNumber: 1, dayNumber: 2 },
    });
    expect(tx.trainingProgramExercise.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        id: uuid(12),
        workoutId: uuid(11),
        exerciseId: catalogId,
        exerciseNameSnapshot: 'Bench press',
        exerciseTypeSnapshot: 'STRENGTH',
        sortOrder: 0,
        notes: 'new',
      },
    });
    expect(tx.trainingProgramSet.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        id: uuid(13),
        programExerciseId: uuid(12),
        setNumber: 1,
        plannedReps: 10,
        restSeconds: 0,
      },
    });
    expect(tx.trainingProgramWorkout.create.mock.invocationCallOrder[0]).toBeLessThan(
      tx.trainingProgramExercise.create.mock.invocationCallOrder[0]!,
    );
    expect(tx.trainingProgramExercise.create.mock.invocationCallOrder[0]).toBeLessThan(
      tx.trainingProgramSet.create.mock.invocationCallOrder[0]!,
    );
  });
  it('reorders after additions and deletions using collision-free positions', async () => {
    await save({
      expectedRevision: revision(current),
      changes: [
        { kind: 'create-set', workoutId, exerciseId, setId: uuid(11), values: { plannedReps: 7 } },
        { kind: 'create-set', workoutId, exerciseId, setId: uuid(12), values: { plannedReps: 9 } },
        { kind: 'delete-set', workoutId, exerciseId, setId },
        { kind: 'reorder-sets', workoutId, exerciseId, values: { setIds: [uuid(12), uuid(11)] } },
      ],
    });
    expect(tx.trainingProgramSet.delete).toHaveBeenCalledExactlyOnceWith({
      where: { id: setId, programExerciseId: exerciseId },
    });
    expect(tx.trainingProgramSet.update).toHaveBeenCalledTimes(4);
    expect(tx.trainingProgramSet.update).toHaveBeenNthCalledWith(3, {
      where: { id: uuid(12), programExerciseId: exerciseId },
      data: { setNumber: 1 },
    });
    expect(tx.trainingProgramSet.update).toHaveBeenNthCalledWith(4, {
      where: { id: uuid(11), programExerciseId: exerciseId },
      data: { setNumber: 2 },
    });
  });
  it.each([
    {
      kind: 'create-workout',
      workoutId: uuid(11),
      values: { title: 'Occupied', weekNumber: 3, dayNumber: 1 },
    },
    { kind: 'delete-exercise', workoutId, exerciseId: uuid(99) },
    { kind: 'create-set', workoutId, exerciseId: uuid(99), setId: uuid(12), values: {} },
    { kind: 'create-exercise', workoutId, exerciseId: uuid(12), values: { exerciseId: uuid(99) } },
  ] as SaveTrainingProgramDraftDto['changes'])(
    'rejects invalid structural ancestry/slot/catalog %j before writes',
    async (change) => {
      await expect(
        save({ expectedRevision: revision(current), changes: [changes[0]!, change] }),
      ).rejects.toBeInstanceOf(DraftVersionStateChanged);
      noWrites();
    },
  );
  it('rejects invalid final duration, duplicate reserved IDs and incomplete order before writes', async () => {
    const batches: SaveTrainingProgramDraftDto['changes'][] = [
      [
        {
          kind: 'create-workout',
          workoutId: uuid(11),
          values: { title: 'Outside', weekNumber: 5, dayNumber: 1 },
        },
      ],
      [
        {
          kind: 'create-workout',
          workoutId: workoutId,
          values: { title: 'Reused', weekNumber: 1, dayNumber: 1 },
        },
      ],
      [{ kind: 'reorder-sets', workoutId, exerciseId, values: { setIds: [] } }],
    ];
    for (const batch of batches)
      await expect(
        save({ expectedRevision: revision(current), changes: batch }),
      ).rejects.toBeInstanceOf(BadRequestException);
    noWrites();
  });
  it('allows a duration shrink after removing out-of-range days, and forbids reusing deleted IDs', async () => {
    await save({
      expectedRevision: revision(current),
      changes: [
        { kind: 'metadata', values: { durationWeeks: 2 } },
        { kind: 'delete-workout', workoutId },
      ],
    });
    expect(tx.trainingProgramWorkout.delete).toHaveBeenCalledExactlyOnceWith({
      where: { id: workoutId, versionId: current.id },
    });
    vi.clearAllMocks();
    await expect(
      save({
        expectedRevision: revision(current),
        changes: [
          { kind: 'delete-workout', workoutId },
          {
            kind: 'create-workout',
            workoutId,
            values: { title: 'Reused', weekNumber: 1, dayNumber: 1 },
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    noWrites();
  });
  it('rejects an oversized reorder plan before any writes', async () => {
    const sets = Array.from({ length: 100 }, (_, i) => ({ id: uuid(100 + i), setNumber: i + 1 }));
    const large = {
      ...current,
      workouts: [
        {
          ...current.workouts[0]!,
          exercises: Array.from({ length: 3 }, (_, i) => ({
            id: uuid(300 + i),
            sortOrder: i,
            notes: null,
            sets: sets.map((set, j) => ({ ...set, id: uuid(500 + 100 * i + j) })),
          })),
        },
      ],
    };
    tx.trainingProgramVersion.findUnique.mockResolvedValue(large);
    await expect(
      save({
        expectedRevision: revision(large),
        changes: large.workouts[0]!.exercises.map((row) => ({
          kind: 'reorder-sets',
          workoutId,
          exerciseId: row.id,
          values: { setIds: row.sets.map((set) => set.id).reverse() },
        })),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    noWrites();
  });
});
