import { draftContentRevision } from '../policies/draft-content-revision.js';
import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';
import { Prisma } from '#prisma/client';
import { DraftVersionCreationConflict } from '../application/draft-version-creation.js';
import { DraftVersionStateChanged } from '../application/draft-version-update.js';
import { TrainingProgramVersionRepository } from '../repositories/training-program-version.repository.js';
import { trainingProgramVersionSelect } from '../selects/training-program-version.select.js';
import { trainingProgramDraftAccessSelect } from '../selects/training-program-access.select.js';
import { trainingProgramVersionListSelect } from '../selects/training-program-query.select.js';

describe('TrainingProgramVersionRepository', () => {
  const models = {
    $transaction: vi.fn(),

    trainingProgram: {
      findFirst: vi.fn(),
    },

    trainingProgramVersion: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };

  const capability = { assertTrainerCapabilityForWrite: vi.fn() };
  let repository: TrainingProgramVersionRepository;

  beforeEach(() => {
    vi.resetAllMocks();

    repository = new TrainingProgramVersionRepository(models as never, capability);
  });

  const ownerWhere = {
    trainerId: 'trainer-1',
    trainer: {
      is: {
        deletedAt: null,
        status: 'ACTIVE',
        role: { not: 'ADMIN' },
        OR: [
          { trainerProfile: { is: { isActive: true } } },
          { role: 'TRAINER', trainerProfile: { is: null } },
        ],
      },
    },
  };

  describe('versions', () => {
    it('should return versions ordered by version number', async () => {
      const versions = [
        { id: 'version-2', version: 2 },
        { id: 'version-1', version: 1 },
      ];

      models.trainingProgramVersion.findMany.mockResolvedValue(versions);

      const result = await repository.findVersions('program-1', 'trainer-1');

      expect(models.trainingProgramVersion.findMany).toHaveBeenCalledWith({
        where: { programId: 'program-1', program: ownerWhere },
        orderBy: { version: 'desc' },
        select: trainingProgramVersionListSelect,
      });

      expect(result).toEqual(versions);
    });

    it('applies program, trainer, publication and cursor scope before taking a bounded page', async () => {
      await repository.findPublishedVersions('program-1', 'trainer-1', {
        limit: 40,
        beforeVersion: 42,
      });

      expect(models.trainingProgramVersion.findMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          programId: 'program-1',
          program: ownerWhere,
          status: 'PUBLISHED',
          version: { lt: 42 },
        },
        orderBy: { version: 'desc' },
        take: 41,
        select: trainingProgramVersionListSelect,
      });
    });

    it('should find a version by ID with additional conditions', async () => {
      const version = { id: 'version-1' };

      models.trainingProgramVersion.findFirst.mockResolvedValue(version);

      const result = await repository.findVersionById('version-1', {
        programId: 'program-1',
      });

      expect(models.trainingProgramVersion.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: 'version-1' }, { programId: 'program-1' }],
        },
        select: trainingProgramVersionSelect,
      });

      expect(result).toEqual(version);
    });

    it('reads a compact draft tree for editor access checks', async () => {
      const snapshot = {
        id: 'version-1',
        status: 'DRAFT',
        durationWeeks: 4,
        workouts: [],
      };

      models.trainingProgramVersion.findFirst.mockResolvedValue(snapshot);

      const result = await repository.findVersionForEditing('version-1', {
        programId: 'program-1',
      });

      expect(models.trainingProgramVersion.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: 'version-1' }, { programId: 'program-1' }],
        },
        select: trainingProgramDraftAccessSelect,
      });

      expect(trainingProgramDraftAccessSelect.workouts.select.exercises.select.sets.select).toEqual(
        { id: true, setNumber: true },
      );
      expect(result).toEqual(snapshot);
    });

    it('should find a version by its program and version number', async () => {
      const version = { id: 'version-2', version: 2 };

      models.trainingProgramVersion.findUnique.mockResolvedValue(version);

      const result = await repository.findVersionByNumber('program-1', 2);

      expect(models.trainingProgramVersion.findUnique).toHaveBeenCalledWith({
        where: {
          programId_version: {
            programId: 'program-1',
            version: 2,
          },
        },
        select: trainingProgramVersionSelect,
      });

      expect(result).toEqual(version);
    });

    it('should find a draft version', async () => {
      const version = { id: 'version-1', status: 'DRAFT' };

      models.trainingProgramVersion.findFirst.mockResolvedValue(version);

      const result = await repository.findDraftVersion('program-1', 'trainer-1');

      expect(models.trainingProgramVersion.findFirst).toHaveBeenCalledWith({
        where: {
          programId: 'program-1',
          program: ownerWhere,
          status: 'DRAFT',
        },
        select: trainingProgramVersionSelect,
      });

      expect(result).toEqual(version);
    });

    it('should create a version', async () => {
      const version = {
        id: 'version-1',
        version: 1,
      };

      models.trainingProgramVersion.create.mockResolvedValue(version);

      const result = await repository.createVersion({
        program: {
          connect: { id: 'program-1' },
        },
        version: 1,
        title: 'Beginner Program',
      });

      expect(models.trainingProgramVersion.create).toHaveBeenCalledWith({
        data: {
          program: {
            connect: { id: 'program-1' },
          },
          version: 1,
          title: 'Beginner Program',
        },
        select: trainingProgramVersionSelect,
      });

      expect(result).toEqual(version);
    });
  });

  describe('createDraftFromLatestPublished', () => {
    it('rejects revoked capability before reading or cloning a program', async () => {
      const tx = {
        $queryRaw: vi.fn(),
        trainingProgramVersion: { findFirst: vi.fn(), create: vi.fn() },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      const denied = new Error('REVOKED');
      capability.assertTrainerCapabilityForWrite.mockRejectedValueOnce(denied);
      await expect(
        repository.createDraftFromLatestPublished('program-1', 'trainer-1'),
      ).rejects.toBe(denied);
      expect(capability.assertTrainerCapabilityForWrite).toHaveBeenCalledExactlyOnceWith(
        tx,
        'trainer-1',
      );
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.trainingProgramVersion.findFirst).not.toHaveBeenCalled();
      expect(tx.trainingProgramVersion.create).not.toHaveBeenCalled();
    });

    it('maps a cloning uniqueness violation to the typed application conflict', async () => {
      const error = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '7.0.0',
      });
      models.$transaction.mockRejectedValue(error);

      await expect(
        repository.createDraftFromLatestPublished('program-1', 'trainer-1'),
      ).rejects.toBeInstanceOf(DraftVersionCreationConflict);
    });

    it('preserves unrelated persistence errors during cloning', async () => {
      const error = new Prisma.PrismaClientKnownRequestError('Transaction conflict', {
        code: 'P2034',
        clientVersion: '7.0.0',
      });
      models.$transaction.mockRejectedValue(error);

      await expect(
        repository.createDraftFromLatestPublished('program-1', 'trainer-1'),
      ).rejects.toBe(error);
    });

    it('copies workouts, exercises and sets into a new draft', async () => {
      const source = {
        id: 'version-2',
        version: 2,
        title: 'Strength Program',
        description: 'Progressive overload',
        durationWeeks: 6,
        workouts: [
          {
            id: 'workout-old',
            weekNumber: 1,
            dayNumber: 1,
            title: 'Upper Body',
            notes: 'Heavy day',
            exercises: [
              {
                id: 'exercise-old',
                exerciseId: 'exercise-1',
                exerciseNameSnapshot: 'Bench Press',
                exerciseTypeSnapshot: 'STRENGTH',
                sortOrder: 0,
                notes: null,
                sets: [
                  {
                    id: 'set-old',
                    setNumber: 1,
                    setType: 'WORKING',
                    plannedReps: 8,
                    plannedWeightKg: 80,
                    plannedDurationSeconds: null,
                    plannedDistanceMeters: null,
                    restSeconds: 120,
                    targetRpe: 8,
                    targetRir: null,
                    notes: null,
                  },
                ],
              },
            ],
          },
        ],
      };

      const draft = {
        id: 'version-3',
        version: 3,
        status: 'DRAFT',
      };

      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'program-1' }]),
        trainingProgramVersion: {
          findFirst: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(source),
          create: vi.fn().mockResolvedValue(draft),
        },
      };

      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );

      const result = await repository.createDraftFromLatestPublished('program-1', 'trainer-1');

      expect(capability.assertTrainerCapabilityForWrite).toHaveBeenCalledExactlyOnceWith(
        tx,
        'trainer-1',
      );
      expect(capability.assertTrainerCapabilityForWrite.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[0]!,
      );
      expect(tx.$queryRaw).toHaveBeenCalledOnce();

      expect(tx.trainingProgramVersion.findFirst).toHaveBeenNthCalledWith(2, {
        where: {
          programId: 'program-1',
          status: 'PUBLISHED',
        },
        orderBy: { version: 'desc' },
        select: trainingProgramVersionSelect,
      });

      expect(tx.trainingProgramVersion.create).toHaveBeenCalledWith({
        data: {
          program: {
            connect: { id: 'program-1' },
          },
          version: 3,
          title: 'Strength Program',
          description: 'Progressive overload',
          durationWeeks: 6,
          status: 'DRAFT',
          workouts: {
            create: [
              {
                weekNumber: 1,
                dayNumber: 1,
                title: 'Upper Body',
                notes: 'Heavy day',
                exercises: {
                  create: [
                    {
                      exercise: {
                        connect: { id: 'exercise-1' },
                      },
                      exerciseNameSnapshot: 'Bench Press',
                      exerciseTypeSnapshot: 'STRENGTH',
                      sortOrder: 0,
                      notes: null,
                      sets: {
                        create: [
                          {
                            setNumber: 1,
                            setType: 'WORKING',
                            plannedReps: 8,
                            plannedWeightKg: 80,
                            plannedDurationSeconds: null,
                            plannedDistanceMeters: null,
                            restSeconds: 120,
                            targetRpe: 8,
                            targetRir: null,
                            notes: null,
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        select: trainingProgramVersionSelect,
      });

      expect(result).toEqual(draft);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.trainingProgramVersion.findFirst.mock.invocationCallOrder[0]!,
      );
    });

    it('returns null when the program does not exist or is archived', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        trainingProgramVersion: {
          findFirst: vi.fn(),
          create: vi.fn(),
        },
      };

      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );

      const result = await repository.createDraftFromLatestPublished('program-1', 'trainer-1');

      expect(tx.$queryRaw).toHaveBeenCalledOnce();

      expect(result).toBeNull();

      expect(tx.trainingProgramVersion.findFirst).not.toHaveBeenCalled();

      expect(tx.trainingProgramVersion.create).not.toHaveBeenCalled();
    });

    it('returns null when a draft version already exists', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'program-1' }]),
        trainingProgramVersion: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'existing-draft',
            version: 3,
            status: 'DRAFT',
          }),
          create: vi.fn(),
        },
      };

      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );

      const result = await repository.createDraftFromLatestPublished('program-1', 'trainer-1');

      expect(tx.trainingProgramVersion.findFirst).toHaveBeenCalledTimes(1);

      expect(tx.trainingProgramVersion.findFirst).toHaveBeenCalledWith({
        where: {
          programId: 'program-1',
          status: 'DRAFT',
        },
        select: { id: true },
      });

      expect(result).toBeNull();

      expect(tx.trainingProgramVersion.create).not.toHaveBeenCalled();
    });

    it('returns null when no published version exists', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'program-1' }]),
        trainingProgramVersion: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(null) // No existing draft
            .mockResolvedValueOnce(null), // No published version
          create: vi.fn(),
        },
      };

      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );

      const result = await repository.createDraftFromLatestPublished('program-1', 'trainer-1');

      expect(tx.trainingProgramVersion.findFirst).toHaveBeenCalledTimes(2);

      expect(tx.trainingProgramVersion.findFirst).toHaveBeenNthCalledWith(1, {
        where: {
          programId: 'program-1',
          status: 'DRAFT',
        },
        select: { id: true },
      });

      expect(tx.trainingProgramVersion.findFirst).toHaveBeenNthCalledWith(2, {
        where: {
          programId: 'program-1',
          status: 'PUBLISHED',
        },
        orderBy: { version: 'desc' },
        select: trainingProgramVersionSelect,
      });

      expect(tx.trainingProgramVersion.create).not.toHaveBeenCalled();

      expect(result).toBeNull();
    });
    it('acquires a parent lock once and returns null before reading when the program was archived', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        trainingProgramVersion: {
          findFirst: vi.fn(),
          create: vi.fn(),
        },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.createDraftFromLatestPublished('program-1', 'trainer-1'),
      ).resolves.toBeNull();
      expect(tx.$queryRaw).toHaveBeenCalledOnce();
      expect(tx.trainingProgramVersion.findFirst).not.toHaveBeenCalled();
      expect(tx.trainingProgramVersion.create).not.toHaveBeenCalled();
    });
  });

  describe('publishVersion', () => {
    const validDraft = {
      id: 'version-1',
      programId: 'program-1',
      status: 'DRAFT',
      durationWeeks: 4,
      workouts: [
        { weekNumber: 1, exercises: [{ exerciseId: 'exercise-1', sets: [{ id: 'set-1' }] }] },
      ],
    };

    it('validates a locked draft before publishing', async () => {
      const publishedVersion = { ...validDraft, status: 'PUBLISHED' };
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'version-1' }])
          .mockResolvedValueOnce([
            { id: 'exercise-1', source: 'GLOBAL', createdById: null, isArchived: false },
          ]),
        trainingProgramVersion: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUnique: vi
            .fn()
            .mockResolvedValueOnce(validDraft)
            .mockResolvedValueOnce(publishedVersion),
        },
        trainingProgram: {
          findUnique: vi.fn().mockResolvedValue({ trainerId: 'trainer-1' }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };

      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );

      const result = await repository.publishVersion(
        'program-1',
        'version-1',
        'trainer-1',
        draftContentRevision(validDraft as unknown as TrainingProgramVersionPayload),
      );

      expect(capability.assertTrainerCapabilityForWrite).toHaveBeenCalledExactlyOnceWith(
        tx,
        'trainer-1',
      );
      expect(capability.assertTrainerCapabilityForWrite.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[0]!,
      );
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
      expect(tx.trainingProgram.findUnique).toHaveBeenCalledWith({
        where: { id: 'program-1' },
        select: { trainerId: true },
      });
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[1]!,
      );
      expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        tx.trainingProgramVersion.updateMany.mock.invocationCallOrder[0]!,
      );
      expect(tx.trainingProgramVersion.findUnique).toHaveBeenCalledTimes(2);
      expect(tx.trainingProgramVersion.updateMany).toHaveBeenCalledWith({
        where: { id: 'version-1', programId: 'program-1', status: 'DRAFT' },
        data: { status: 'PUBLISHED', publishedAt: expect.any(Date) },
      });
      expect(tx.trainingProgram.updateMany).toHaveBeenCalledWith({
        where: { id: 'program-1', trainerId: 'trainer-1', status: { not: 'ARCHIVED' } },
        data: { status: 'PUBLISHED' },
      });
      expect(result).toEqual(publishedVersion);
    });

    it('rejects a stale reviewed revision under the version lock before any publication writes', async () => {
      const revision = draftContentRevision(validDraft as unknown as TrainingProgramVersionPayload);
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'version-1' }]),
        trainingProgramVersion: {
          findUnique: vi.fn().mockResolvedValue({ ...validDraft, title: 'Changed after preview' }),
          updateMany: vi.fn(),
        },
        trainingProgram: { updateMany: vi.fn() },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      expect(
        await repository.publishVersion('program-1', 'version-1', 'trainer-1', revision),
      ).toBeNull();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.trainingProgramVersion.findUnique.mock.invocationCallOrder[0]!,
      );
      expect(tx.trainingProgramVersion.updateMany).not.toHaveBeenCalled();
      expect(tx.trainingProgram.updateMany).not.toHaveBeenCalled();
    });

    it('returns null when the version is no longer a draft', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        trainingProgramVersion: { findUnique: vi.fn(), updateMany: vi.fn() },
        trainingProgram: { updateMany: vi.fn() },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      expect(await repository.publishVersion('program-1', 'version-1', 'trainer-1')).toBeNull();
      expect(tx.trainingProgramVersion.findUnique).not.toHaveBeenCalled();
      expect(tx.trainingProgramVersion.updateMany).not.toHaveBeenCalled();
    });

    it('rejects invalid current draft without changing its status', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'version-1' }]),
        trainingProgramVersion: {
          findUnique: vi.fn().mockResolvedValue({ ...validDraft, workouts: [] }),
          updateMany: vi.fn(),
        },
        trainingProgram: { updateMany: vi.fn() },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.publishVersion('program-1', 'version-1', 'trainer-1'),
      ).rejects.toThrow('A program must contain at least one workout');
      expect(tx.trainingProgramVersion.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a workout beyond the declared duration', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'version-1' }]),
        trainingProgramVersion: {
          findUnique: vi.fn().mockResolvedValue({
            ...validDraft,
            durationWeeks: 2,
            workouts: [{ weekNumber: 3, exercises: [{ sets: [{}] }] }],
          }),
          updateMany: vi.fn(),
        },
        trainingProgram: { updateMany: vi.fn() },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.publishVersion('program-1', 'version-1', 'trainer-1'),
      ).rejects.toThrow('A workout week cannot exceed the program duration');
      expect(tx.trainingProgramVersion.updateMany).not.toHaveBeenCalled();
    });

    it('rolls back publication when the program was archived', async () => {
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'version-1' }])
          .mockResolvedValueOnce([
            { id: 'exercise-1', source: 'GLOBAL', createdById: null, isArchived: false },
          ]),
        trainingProgramVersion: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUnique: vi.fn().mockResolvedValue(validDraft),
        },
        trainingProgram: {
          findUnique: vi.fn().mockResolvedValue({ trainerId: 'trainer-1' }),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      expect(await repository.publishVersion('program-1', 'version-1', 'trainer-1')).toBeNull();
      expect(tx.trainingProgramVersion.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.trainingProgram.updateMany).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        caseName: 'archived global source',
        source: { id: 'exercise-1', source: 'GLOBAL', createdById: null, isArchived: true },
      },
      {
        caseName: 'athlete-owned source',
        source: {
          id: 'exercise-1',
          source: 'ATHLETE_CUSTOM',
          createdById: 'athlete-1',
          isArchived: false,
        },
      },
      {
        caseName: 'another trainer source',
        source: {
          id: 'exercise-1',
          source: 'TRAINER_CUSTOM',
          createdById: 'trainer-2',
          isArchived: false,
        },
      },
    ])('rejects publishing with $caseName', async ({ source }) => {
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'version-1' }])
          .mockResolvedValueOnce([source]),
        trainingProgramVersion: {
          findUnique: vi.fn().mockResolvedValue(validDraft),
          updateMany: vi.fn(),
        },
        trainingProgram: {
          findUnique: vi.fn().mockResolvedValue({ trainerId: 'trainer-1' }),
          updateMany: vi.fn(),
        },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.publishVersion('program-1', 'version-1', 'trainer-1'),
      ).rejects.toThrow('A program references unavailable exercises');
      expect(tx.trainingProgramVersion.updateMany).not.toHaveBeenCalled();
      expect(tx.trainingProgram.updateMany).not.toHaveBeenCalled();
    });

    it('rejects source IDs that disappeared before publication locks', async () => {
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'version-1' }])
          .mockResolvedValueOnce([]),
        trainingProgramVersion: {
          findUnique: vi.fn().mockResolvedValue(validDraft),
          updateMany: vi.fn(),
        },
        trainingProgram: {
          findUnique: vi.fn().mockResolvedValue({ trainerId: 'trainer-1' }),
          updateMany: vi.fn(),
        },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.publishVersion('program-1', 'version-1', 'trainer-1'),
      ).rejects.toThrow('A program references unavailable exercises');
      expect(tx.trainingProgramVersion.updateMany).not.toHaveBeenCalled();
    });

    it('accepts active trainer-authored exercises and locks each reference only once', async () => {
      const published = { ...validDraft, status: 'PUBLISHED' };
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'version-1' }])
          .mockResolvedValueOnce([
            {
              id: 'exercise-1',
              source: 'TRAINER_CUSTOM',
              createdById: 'trainer-1',
              isArchived: false,
            },
          ]),
        trainingProgramVersion: {
          findUnique: vi
            .fn()
            .mockResolvedValueOnce({
              ...validDraft,
              workouts: [
                {
                  weekNumber: 1,
                  exercises: [
                    { exerciseId: 'exercise-1', sets: [{}] },
                    { exerciseId: 'exercise-1', sets: [{}] },
                  ],
                },
              ],
            })
            .mockResolvedValueOnce(published),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        trainingProgram: {
          findUnique: vi.fn().mockResolvedValue({ trainerId: 'trainer-1' }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.publishVersion('program-1', 'version-1', 'trainer-1'),
      ).resolves.toEqual(published);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
      expect(tx.trainingProgramVersion.updateMany).toHaveBeenCalledOnce();
    });

    it('propagates unexpected transaction errors', async () => {
      const databaseError = new Error('Database connection lost');
      models.$transaction.mockRejectedValue(databaseError);
      await expect(repository.publishVersion('program-1', 'version-1', 'trainer-1')).rejects.toBe(
        databaseError,
      );
    });
  });

  describe('draft update boundary', () => {
    beforeEach(() => {
      models.$transaction.mockImplementation((callback) => callback(models));
    });

    it('rejects revoked capability before accessing the draft', async () => {
      const denied = new Error('Trainer capability revoked');
      capability.assertTrainerCapabilityForWrite.mockRejectedValueOnce(denied);

      await expect(
        repository.updateDraftVersion('program-1', 'version-1', 'trainer-1', { durationWeeks: 4 }),
      ).rejects.toBe(denied);
      expect(capability.assertTrainerCapabilityForWrite).toHaveBeenCalledExactlyOnceWith(
        models,
        'trainer-1',
      );
      expect(models.trainingProgramVersion.update).not.toHaveBeenCalled();
    });

    it('scopes the write to the requested program and draft version', async () => {
      const updated = { id: 'version-1', title: 'Updated' };
      models.trainingProgramVersion.update.mockResolvedValue(updated);

      await expect(
        repository.updateDraftVersion('program-1', 'version-1', 'trainer-1', { title: 'Updated' }),
      ).resolves.toBe(updated);
      expect(models.trainingProgramVersion.update).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: 'version-1',
          programId: 'program-1',
          status: 'DRAFT',
          program: { trainerId: 'trainer-1', status: { not: 'ARCHIVED' } },
        },
        data: { title: 'Updated' },
        select: trainingProgramVersionSelect,
      });
    });

    it('translates a missing conditional update to a typed stale-state error', async () => {
      const error = new Prisma.PrismaClientKnownRequestError('Record not found', {
        code: 'P2025',
        clientVersion: '7.0.0',
      });
      models.trainingProgramVersion.update.mockRejectedValue(error);

      await expect(
        repository.updateDraftVersion('program-1', 'version-1', 'trainer-1', { title: 'Updated' }),
      ).rejects.toBeInstanceOf(DraftVersionStateChanged);
    });

    it('preserves unexpected Prisma errors without remapping them', async () => {
      const error = new Prisma.PrismaClientKnownRequestError('Transaction conflict', {
        code: 'P2034',
        clientVersion: '7.0.0',
      });
      models.trainingProgramVersion.update.mockRejectedValue(error);

      await expect(
        repository.updateDraftVersion('program-1', 'version-1', 'trainer-1', { title: 'Updated' }),
      ).rejects.toBe(error);
    });
  });

  describe('durationWeeks updates', () => {
    it('rejects shrinking below an existing workout week under a row lock', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'version-1' }]),
        trainingProgramWorkout: {
          findFirst: vi.fn().mockResolvedValue({ weekNumber: 5 }),
        },
        trainingProgramVersion: { update: vi.fn() },
      };
      models.$transaction.mockImplementation(
        (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
      );
      await expect(
        repository.updateDraftVersion('program-1', 'version-1', 'trainer-1', { durationWeeks: 4 }),
      ).rejects.toThrow('A workout week cannot exceed the program duration');
      expect(tx.trainingProgramVersion.update).not.toHaveBeenCalled();
    });
  });
});
