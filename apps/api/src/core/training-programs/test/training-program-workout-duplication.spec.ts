import { TrainingProgramWorkoutRepository } from '../repositories/training-program-workout.repository.js';
import { trainingProgramVersionSelect } from '../selects/training-program-version.select.js';
import { duplicateTrainingProgramWorkoutSchema } from '../dto/duplicate-training-program-workout.dto.js';

describe('atomic workout duplication', () => {
  const gate = { assertTrainerCapabilityForWrite: vi.fn() };
  const tx = {
    $queryRaw: vi.fn(),
    trainingProgramVersion: { findUnique: vi.fn(), update: vi.fn() },
  };
  const prisma = { $transaction: vi.fn() };
  const args = [
    'program',
    'version',
    'trainer',
    'source',
    { weekNumber: 2, dayNumber: 3 },
  ] as const;
  const set = {
    setNumber: 1,
    setType: 'WORKING',
    plannedReps: 8,
    plannedWeightKg: '62.5',
    plannedDurationSeconds: null,
    plannedDistanceMeters: null,
    restSeconds: 0,
    targetRpe: '8.5',
    targetRir: 0,
    notes: 'Tempo',
  };
  const exercise = {
    exerciseId: 'catalog',
    exerciseNameSnapshot: 'Bench',
    exerciseTypeSnapshot: 'STRENGTH',
    sortOrder: 4,
    notes: 'Pause',
  };
  const source = {
    id: 'source',
    weekNumber: 1,
    dayNumber: 1,
    title: 'Push',
    notes: 'Day notes',
    exercises: [
      {
        ...exercise,
        id: 'old-exercise',
        sets: [{ ...set, id: 'old-set', programExerciseId: 'old-exercise' }],
      },
    ],
  };
  const current = { status: 'DRAFT', durationWeeks: 4, workouts: [source] };
  let repo: TrainingProgramWorkoutRepository;
  beforeEach(() => {
    vi.resetAllMocks();
    repo = new TrainingProgramWorkoutRepository(prisma as never, gate);
    prisma.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.$queryRaw.mockResolvedValue([{ id: 'version' }]);
    tx.trainingProgramVersion.findUnique.mockResolvedValue(current);
    tx.trainingProgramVersion.update.mockResolvedValue({ id: 'version' });
  });
  it('locks the authorized draft before reading and copies every prescription with new IDs', async () => {
    expect(await repo.duplicateWorkout(...args)).toEqual({ id: 'version' });
    expect(gate.assertTrainerCapabilityForWrite).toHaveBeenCalledExactlyOnceWith(tx, 'trainer');
    expect(gate.assertTrainerCapabilityForWrite.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0]!,
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.trainingProgramVersion.findUnique.mock.invocationCallOrder[0]!,
    );
    expect(tx.$queryRaw.mock.calls[0]?.slice(1)).toEqual(['version', 'program', 'trainer']);
    expect(tx.trainingProgramVersion.update).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'version',
        programId: 'program',
        status: 'DRAFT',
        program: { trainerId: 'trainer', status: { not: 'ARCHIVED' } },
      },
      data: {
        updatedAt: expect.any(Date),
        workouts: {
          create: {
            weekNumber: 2,
            dayNumber: 3,
            title: 'Push',
            notes: 'Day notes',
            exercises: {
              create: [
                {
                  exercise: { connect: { id: 'catalog' } },
                  exerciseNameSnapshot: 'Bench',
                  exerciseTypeSnapshot: 'STRENGTH',
                  sortOrder: 4,
                  notes: 'Pause',
                  sets: { create: [set] },
                },
              ],
            },
          },
        },
      },
      select: trainingProgramVersionSelect,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('does not read source if the owned editable lock fails', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    expect(await repo.duplicateWorkout(...args)).toBeNull();
    expect(tx.trainingProgramVersion.findUnique).not.toHaveBeenCalled();
    expect(tx.trainingProgramVersion.update).not.toHaveBeenCalled();
  });
  it.each([
    { ...current, durationWeeks: 1 },
    { ...current, status: 'PUBLISHED' },
    { ...current, workouts: [] },
    { ...current, workouts: [source, { ...source, id: 'occupied', weekNumber: 2, dayNumber: 3 }] },
    null,
  ])('rejects a changed draft after locking %#', async (value) => {
    tx.trainingProgramVersion.findUnique.mockResolvedValue(value);
    expect(await repo.duplicateWorkout(...args)).toBeNull();
    expect(tx.trainingProgramVersion.update).not.toHaveBeenCalled();
  });
  it('does not acquire the draft lock after a revoked grant', async () => {
    gate.assertTrainerCapabilityForWrite.mockRejectedValue(new Error('revoked'));
    await expect(repo.duplicateWorkout(...args)).rejects.toThrow('revoked');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it('rejects extra fields, invalid positions and fractional input', () => {
    expect(
      duplicateTrainingProgramWorkoutSchema.safeParse({ weekNumber: 52, dayNumber: 7 }).success,
    ).toBe(true);
    for (const input of [
      { weekNumber: 53, dayNumber: 1 },
      { weekNumber: 1, dayNumber: 0 },
      { weekNumber: 1.5, dayNumber: 1 },
      { weekNumber: 1, dayNumber: 1, title: 'override' },
    ])
      expect(duplicateTrainingProgramWorkoutSchema.safeParse(input).success).toBe(false);
  });
});
