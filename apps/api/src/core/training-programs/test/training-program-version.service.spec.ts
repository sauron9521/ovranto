import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';
import { draftContentRevision } from '../policies/draft-content-revision.js';
import { publishReviewedVersionSchema } from '../dto/publish-reviewed-version.dto.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DraftVersionCreationConflict } from '../application/draft-version-creation.js';
import { DraftVersionStateChanged } from '../application/draft-version-update.js';
import { createPublishProgramUseCase } from '../publication.provider.js';
import { TrainingProgramVersionService } from '../services/training-program-version.service.js';
import type { TrainingProgramActor } from '../types/training-program.types.js';

describe('TrainingProgramVersionService', () => {
  const repository = {
    findVersions: vi.fn(),
    findPublishedVersions: vi.fn(),
    findVersionById: vi.fn(),
    findDraftVersion: vi.fn(),
    createDraftFromLatestPublished: vi.fn(),
    updateDraftVersion: vi.fn(),
    saveDraftContent: vi.fn(),
    publishVersion: vi.fn(),
  };
  const crud = { findOne: vi.fn() };
  const exerciseReader = { findAvailableForTrainingProgram: vi.fn() };
  const trainer: TrainingProgramActor = { id: 'trainer-1', role: 'TRAINER' };
  const athlete: TrainingProgramActor = { id: 'athlete-1', role: 'ATHLETE' };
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

  const ids = ['program-1', 'version-1'] as const;
  const draft = () => ({
    id: 'version-1',
    status: 'DRAFT' as const,
    durationWeeks: 4,
    workouts: [
      {
        id: 'workout-1',
        weekNumber: 3,
        exercises: [{ id: 'exercise-1', sets: [{ id: 'set-1' }] }],
      },
    ],
  });
  let service: TrainingProgramVersionService;

  beforeEach(() => {
    vi.resetAllMocks();
    service = new TrainingProgramVersionService(
      repository as never,
      crud as never,
      createPublishProgramUseCase(repository as never, crud as never),
      exerciseReader,
    );
    crud.findOne.mockResolvedValue({ id: ids[0], status: 'DRAFT' });
    repository.findVersionById.mockResolvedValue(draft());
  });

  it('requires a strict canonical reviewed revision DTO', () => {
    expect(
      publishReviewedVersionSchema.safeParse({ expectedRevision: 'a'.repeat(64) }).success,
    ).toBe(true);
    for (const value of [
      {},
      { expectedRevision: 'a'.repeat(63) },
      { expectedRevision: 'A'.repeat(64) },
      { expectedRevision: 'a'.repeat(64), force: true },
      null,
    ])
      expect(publishReviewedVersionSchema.safeParse(value).success).toBe(false);
  });

  it('returns a revision only for an owned active draft', async () => {
    await expect(service.findDraftContent(...ids, trainer)).resolves.toEqual({
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
      version: draft(),
    });
    expect(repository.findVersionById).toHaveBeenCalledExactlyOnceWith(ids[1], {
      programId: ids[0],
      program: { ...ownerWhere, status: { not: 'ARCHIVED' } },
    });
    repository.findVersionById.mockResolvedValue({ ...draft(), status: 'PUBLISHED' });
    await expect(service.findDraftContent(...ids, trainer)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
  it('rejects archive or revoked ownership before reading or saving batch content', async () => {
    const input = {
      expectedRevision: 'a'.repeat(64),
      changes: [{ kind: 'metadata' as const, values: { title: 'New' } }],
    };
    crud.findOne.mockResolvedValue({ status: 'ARCHIVED' });
    await expect(service.findDraftContent(...ids, trainer)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.saveDraftContent(...ids, trainer, input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    crud.findOne.mockRejectedValue(new ForbiddenException());
    await expect(service.saveDraftContent(...ids, trainer, input)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repository.findVersionById).not.toHaveBeenCalled();
    expect(repository.saveDraftContent).not.toHaveBeenCalled();
  });
  it('maps stale batch revisions to conflict and returns confirmed canonical snapshots', async () => {
    const input = {
      expectedRevision: 'a'.repeat(64),
      changes: [{ kind: 'metadata' as const, values: { title: 'New' } }],
    };
    repository.saveDraftContent
      .mockRejectedValueOnce(new DraftVersionStateChanged())
      .mockResolvedValueOnce(draft());
    await expect(service.saveDraftContent(...ids, trainer, input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.saveDraftContent(...ids, trainer, input)).resolves.toEqual({
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
      version: draft(),
    });
  });

  it('resolves distinct catalog snapshots through the exercise reader before a structural batch', async () => {
    const exercise = {
      id: 'catalog-1',
      name: 'Server exercise',
      exerciseType: 'STRENGTH' as const,
    };
    exerciseReader.findAvailableForTrainingProgram.mockResolvedValue(exercise);
    repository.saveDraftContent.mockResolvedValue(draft());
    const input = {
      expectedRevision: 'a'.repeat(64),
      changes: [
        {
          kind: 'create-exercise' as const,
          workoutId: 'workout-1',
          exerciseId: 'new-1',
          values: { exerciseId: exercise.id },
        },
        {
          kind: 'create-exercise' as const,
          workoutId: 'workout-1',
          exerciseId: 'new-2',
          values: { exerciseId: exercise.id },
        },
      ],
    };
    await service.saveDraftContent(...ids, trainer, input);
    expect(exerciseReader.findAvailableForTrainingProgram).toHaveBeenCalledExactlyOnceWith(
      exercise.id,
      trainer,
    );
    expect(repository.saveDraftContent).toHaveBeenCalledExactlyOnceWith(
      ...ids,
      trainer.id,
      input,
      new Map([[exercise.id, exercise]]),
    );
  });

  it('does not save a batch containing an unavailable catalog exercise', async () => {
    exerciseReader.findAvailableForTrainingProgram.mockRejectedValue(new NotFoundException());
    const input = {
      expectedRevision: 'a'.repeat(64),
      changes: [
        {
          kind: 'create-exercise' as const,
          workoutId: 'workout-1',
          exerciseId: 'new-1',
          values: { exerciseId: 'foreign-exercise' },
        },
      ],
    };
    await expect(service.saveDraftContent(...ids, trainer, input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.saveDraftContent).not.toHaveBeenCalled();
  });

  it('lists versions only after a program ownership lookup', async () => {
    const versions = [{ id: ids[1], version: 1 }];
    repository.findVersions.mockResolvedValue(versions);
    await expect(service.findVersions(ids[0], trainer)).resolves.toBe(versions);
    expect(crud.findOne).toHaveBeenCalledExactlyOnceWith(ids[0], trainer);
    expect(repository.findVersions).toHaveBeenCalledExactlyOnceWith(ids[0], trainer.id);
    expect(crud.findOne.mock.invocationCallOrder[0]).toBeLessThan(
      repository.findVersions.mock.invocationCallOrder[0]!,
    );
  });

  it('does not list versions when program access is denied', async () => {
    crud.findOne.mockRejectedValue(new ForbiddenException());
    await expect(service.findVersions(ids[0], athlete)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.findVersions).not.toHaveBeenCalled();
  });

  it('uses the last returned version as the cursor when the repository finds another row', async () => {
    const query = { limit: 1, beforeVersion: 4 };
    const versions = [{ version: 3 }, { version: 2 }];
    repository.findPublishedVersions.mockResolvedValue(versions);

    await expect(service.findPublishedVersions(ids[0], trainer, query)).resolves.toEqual({
      data: [versions[0]],
      nextBeforeVersion: 3,
    });
    expect(crud.findOne).toHaveBeenCalledExactlyOnceWith(ids[0], trainer);
    expect(repository.findPublishedVersions).toHaveBeenCalledExactlyOnceWith(
      ids[0],
      trainer.id,
      query,
    );
  });

  it('returns a null cursor when all remaining published versions fit', async () => {
    const data = [{ version: 1 }];
    repository.findPublishedVersions.mockResolvedValue(data);
    await expect(service.findPublishedVersions(ids[0], trainer, { limit: 1 })).resolves.toEqual({
      data,
      nextBeforeVersion: null,
    });
  });

  it('scopes the version lookup to the requested program', async () => {
    await expect(service.findVersion(...ids, trainer)).resolves.toEqual(draft());
    expect(repository.findVersionById).toHaveBeenCalledExactlyOnceWith(ids[1], {
      programId: ids[0],
      program: ownerWhere,
    });
  });

  it('does not expose versions from another program', async () => {
    repository.findVersionById.mockResolvedValue(null);
    await expect(service.findVersion(...ids, trainer)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not fetch a version when program access is denied', async () => {
    crud.findOne.mockRejectedValue(new ForbiddenException());
    await expect(service.findVersion(...ids, athlete)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.findVersionById).not.toHaveBeenCalled();
  });

  it('creates a draft from the latest published version when no draft exists', async () => {
    repository.findDraftVersion.mockResolvedValue(null);
    const created = { id: 'version-2', status: 'DRAFT' };
    repository.createDraftFromLatestPublished.mockResolvedValue(created);
    await expect(service.createNextDraft(ids[0], trainer)).resolves.toBe(created);
    expect(repository.findDraftVersion).toHaveBeenCalledExactlyOnceWith(ids[0], trainer.id);
    expect(repository.createDraftFromLatestPublished).toHaveBeenCalledExactlyOnceWith(
      ids[0],
      trainer.id,
    );
  });

  it('does not read or clone drafts when access is denied', async () => {
    const denied = new ForbiddenException();
    crud.findOne.mockRejectedValue(denied);

    await expect(service.createNextDraft(ids[0], athlete)).rejects.toBe(denied);
    expect(repository.findDraftVersion).not.toHaveBeenCalled();
    expect(repository.createDraftFromLatestPublished).not.toHaveBeenCalled();
  });

  it('refuses to clone an archived program', async () => {
    crud.findOne.mockResolvedValue({ id: ids[0], status: 'ARCHIVED' });
    await expect(service.createNextDraft(ids[0], trainer)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repository.findDraftVersion).not.toHaveBeenCalled();
  });

  it('does not clone when an editable draft already exists', async () => {
    repository.findDraftVersion.mockResolvedValue(draft());
    await expect(service.createNextDraft(ids[0], trainer)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repository.createDraftFromLatestPublished).not.toHaveBeenCalled();
  });

  it('rejects a clone when no published version exists', async () => {
    repository.findDraftVersion.mockResolvedValue(null);
    repository.createDraftFromLatestPublished.mockResolvedValue(null);
    await expect(service.createNextDraft(ids[0], trainer)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('maps a concurrently created draft to a conflict', async () => {
    repository.findDraftVersion.mockResolvedValue(null);
    repository.createDraftFromLatestPublished.mockRejectedValue(new DraftVersionCreationConflict());
    await expect(service.createNextDraft(ids[0], trainer)).rejects.toThrow(
      new ConflictException('A draft version already exists or was created concurrently'),
    );
  });

  it('preserves unexpected clone failures for diagnostics', async () => {
    const failure = new Error('database unavailable');
    repository.findDraftVersion.mockResolvedValue(null);
    repository.createDraftFromLatestPublished.mockRejectedValue(failure);
    await expect(service.createNextDraft(ids[0], trainer)).rejects.toBe(failure);
  });

  it('rejects changes to archived programs before loading a version', async () => {
    crud.findOne.mockResolvedValue({ id: ids[0], status: 'ARCHIVED' });
    await expect(
      service.updateDraftVersion(...ids, trainer, { title: 'New' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.findVersionById).not.toHaveBeenCalled();
  });

  it('rejects editing published versions', async () => {
    repository.findVersionById.mockResolvedValue({ ...draft(), status: 'PUBLISHED' });
    await expect(
      service.updateDraftVersion(...ids, trainer, { title: 'New' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.updateDraftVersion).not.toHaveBeenCalled();
  });

  it('rejects a draft update without any fields', async () => {
    await expect(service.updateDraftVersion(...ids, trainer, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.updateDraftVersion).not.toHaveBeenCalled();
  });

  it('refuses to shorten duration past a scheduled workout', async () => {
    await expect(
      service.updateDraftVersion(...ids, trainer, { durationWeeks: 2 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.updateDraftVersion).not.toHaveBeenCalled();
  });

  it('allows the workout on the last week and preserves null as unbounded', async () => {
    const updated = { id: ids[1], durationWeeks: 3 };
    repository.updateDraftVersion.mockResolvedValue(updated);
    await expect(service.updateDraftVersion(...ids, trainer, { durationWeeks: 3 })).resolves.toBe(
      updated,
    );
    await service.updateDraftVersion(...ids, trainer, { durationWeeks: null });
    expect(repository.updateDraftVersion).toHaveBeenNthCalledWith(1, ids[0], ids[1], trainer.id, {
      durationWeeks: 3,
    });
    expect(repository.updateDraftVersion).toHaveBeenNthCalledWith(2, ids[0], ids[1], trainer.id, {
      durationWeeks: null,
    });
  });

  it('trims titles, normalizes blank descriptions and keeps unrelated fields untouched', async () => {
    await service.updateDraftVersion(...ids, trainer, {
      title: '  Progressive overload  ',
      description: '   ',
    });
    expect(repository.updateDraftVersion).toHaveBeenCalledExactlyOnceWith(
      ids[0],
      ids[1],
      trainer.id,
      {
        title: 'Progressive overload',
        description: null,
      },
    );
  });

  it('normalizes a non-empty description and leaves other values unmodified', async () => {
    await service.updateDraftVersion(...ids, trainer, {
      description: '  Focus on technique  ',
      durationWeeks: 5,
    });
    expect(repository.updateDraftVersion).toHaveBeenCalledExactlyOnceWith(
      ids[0],
      ids[1],
      trainer.id,
      {
        description: 'Focus on technique',
        durationWeeks: 5,
      },
    );
  });

  it('maps a concurrent draft publication during update to conflict', async () => {
    repository.updateDraftVersion.mockRejectedValue(new DraftVersionStateChanged());
    await expect(
      service.updateDraftVersion(...ids, trainer, { title: 'New' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not hide unexpected update failures', async () => {
    const failure = new Error('connection closed');
    repository.updateDraftVersion.mockRejectedValue(failure);
    await expect(service.updateDraftVersion(...ids, trainer, { title: 'New' })).rejects.toBe(
      failure,
    );
  });

  it('refuses to publish archived programs before accessing a draft', async () => {
    crud.findOne.mockResolvedValue({ id: ids[0], status: 'ARCHIVED' });
    await expect(service.publishVersion(...ids, trainer)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.findVersionById).not.toHaveBeenCalled();
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });

  it('refuses to publish an already published version', async () => {
    repository.findVersionById.mockResolvedValue({ ...draft(), status: 'PUBLISHED' });
    await expect(service.publishVersion(...ids, trainer)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });

  it('rejects an empty draft before attempting the publishing transaction', async () => {
    repository.findVersionById.mockResolvedValue({ ...draft(), workouts: [] });
    await expect(service.publishVersion(...ids, trainer)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });

  it('rejects a draft with missing sets before committing publication', async () => {
    repository.findVersionById.mockResolvedValue({
      ...draft(),
      workouts: [
        {
          weekNumber: 1,
          exercises: [{ sets: [] }],
        },
      ],
    });
    await expect(service.publishVersion(...ids, trainer)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });

  it('rejects a stale preview before the transaction and forwards a matching revision to the locked adapter', async () => {
    const revision = draftContentRevision(draft() as unknown as TrainingProgramVersionPayload);
    await expect(service.publishVersion(...ids, trainer, 'f'.repeat(64))).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repository.publishVersion).not.toHaveBeenCalled();
    const published = { ...draft(), status: 'PUBLISHED' };
    repository.publishVersion.mockResolvedValue(published);
    await expect(service.publishVersion(...ids, trainer, revision)).resolves.toBe(published);
    expect(repository.publishVersion).toHaveBeenCalledExactlyOnceWith(...ids, trainer.id, revision);
  });

  it('returns the published snapshot from the repository', async () => {
    const published = { id: ids[1], status: 'PUBLISHED' };
    repository.publishVersion.mockResolvedValue(published);
    await expect(service.publishVersion(...ids, trainer)).resolves.toBe(published);
    expect(repository.publishVersion).toHaveBeenCalledExactlyOnceWith(...ids, trainer.id);
  });

  it('maps an obsolete draft discovered during the publishing transaction to conflict', async () => {
    repository.publishVersion.mockResolvedValue(null);
    await expect(service.publishVersion(...ids, trainer)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechecks access before reading a version and does not publish after revocation', async () => {
    crud.findOne
      .mockResolvedValueOnce({ id: ids[0], status: 'DRAFT' })
      .mockRejectedValueOnce(new ForbiddenException());
    await expect(service.publishVersion(...ids, trainer)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repository.findVersionById).not.toHaveBeenCalled();
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });

  it('preserves the scoped version not-found response', async () => {
    repository.findVersionById.mockResolvedValue(null);
    await expect(service.publishVersion(...ids, trainer)).rejects.toThrow(
      new NotFoundException('Training program version not found'),
    );
    expect(repository.findVersionById).toHaveBeenCalledExactlyOnceWith(ids[1], {
      programId: ids[0],
      program: ownerWhere,
    });
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });

  it('does not allow an unauthorized trainer to publish any version', async () => {
    crud.findOne.mockRejectedValue(new NotFoundException());
    await expect(service.publishVersion(...ids, athlete)).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.publishVersion).not.toHaveBeenCalled();
  });
});
