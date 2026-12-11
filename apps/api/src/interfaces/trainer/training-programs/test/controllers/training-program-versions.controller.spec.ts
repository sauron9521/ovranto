import { createHash } from 'node:crypto';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

import { TrainingProgramVersionsController } from '../../controllers/training-program-versions.controller.js';
import { TrainerTrainingProgramsApiModule } from '../../trainer-training-programs-api.module.js';
import {
  TrainingProgramsService,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';

describe('TrainingProgramVersionsController', () => {
  const service = {
    findVersions: vi.fn(),
    findPublishedVersions: vi.fn(),
    createNextDraft: vi.fn(),
    findVersion: vi.fn(),
    findDraftContent: vi.fn(),
    saveDraftContent: vi.fn(),
    updateDraftVersion: vi.fn(),
    publishVersion: vi.fn(),
    publishReviewedVersion: vi.fn(),
  };
  const authorization = { authorize: vi.fn() };
  let controller: TrainingProgramVersionsController;
  const actor: TrainingProgramActor = { id: 'trainer-1', role: 'TRAINER' };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new TrainingProgramVersionsController(
      service as unknown as TrainingProgramsService,
      authorization as never,
    );
  });

  it('should publish a version', async () => {
    service.publishVersion.mockResolvedValue({
      id: 'version-1',
      status: 'PUBLISHED',
    });

    await controller.publishVersion('program-1', 'version-1', {
      ...actor,
      role: 'TRAINER',
      realm: 'ordinary',
    });

    expect(service.publishVersion).toHaveBeenCalledWith('program-1', 'version-1', actor);
  });

  it('forwards the required reviewed revision without changing the owner context', async () => {
    const revision = 'a'.repeat(64);
    await controller.publishReviewedVersion(
      'program-1',
      'version-1',
      { ...actor, role: 'TRAINER', realm: 'ordinary' },
      {
        expectedRevision: revision,
      },
    );
    expect(service.publishReviewedVersion).toHaveBeenCalledExactlyOnceWith(
      'program-1',
      'version-1',
      actor,
      revision,
    );
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        Object.getOwnPropertyDescriptor(
          TrainingProgramVersionsController.prototype,
          'publishReviewedVersion',
        )?.value,
      ),
    ).toBe(200);
  });

  it('lists versions without changing the actor or program ID', async () => {
    service.findVersions.mockResolvedValue([]);
    await expect(
      controller.findVersions('program-1', { ...actor, role: 'TRAINER', realm: 'ordinary' }),
    ).resolves.toEqual([]);
    expect(service.findVersions).toHaveBeenCalledWith('program-1', actor);
  });

  it('passes the validated published version query to the facade', async () => {
    const page = { data: [], nextBeforeVersion: null };
    const query = { limit: 20, beforeVersion: 41 };
    service.findPublishedVersions.mockResolvedValue(page);
    await expect(
      controller.findPublishedVersions(
        'program-1',
        { ...actor, role: 'TRAINER', realm: 'ordinary' },
        query,
      ),
    ).resolves.toBe(page);
    expect(service.findPublishedVersions).toHaveBeenCalledWith('program-1', actor, query);
  });

  it('creates a new draft from an existing program', async () => {
    service.createNextDraft.mockResolvedValue({ id: 'draft-2' });
    await expect(
      controller.createNextDraft('program-1', { ...actor, role: 'TRAINER', realm: 'ordinary' }),
    ).resolves.toEqual({
      id: 'draft-2',
    });
    expect(service.createNextDraft).toHaveBeenCalledWith('program-1', actor);
  });

  it('retrieves a version with actor context', async () => {
    service.findVersion.mockResolvedValue({ id: 'version-1' });
    await expect(
      controller.findVersion('program-1', 'version-1', {
        ...actor,
        role: 'TRAINER',
        realm: 'ordinary',
      }),
    ).resolves.toEqual({
      id: 'version-1',
    });
    expect(service.findVersion).toHaveBeenCalledWith('program-1', 'version-1', actor);
  });

  it('forwards draft updates to the service without altering DTOs', async () => {
    const body = { title: 'Updated draft' };
    service.updateDraftVersion.mockResolvedValue({ id: 'version-1', ...body });
    await expect(
      controller.updateDraftVersion(
        'program-1',
        'version-1',
        { ...actor, role: 'TRAINER', realm: 'ordinary' },
        body,
      ),
    ).resolves.toMatchObject(body);
    expect(service.updateDraftVersion).toHaveBeenCalledWith('program-1', 'version-1', actor, body);
  });

  it('registers the versions controller in the Trainer leaf', () => {
    const registered: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      TrainerTrainingProgramsApiModule,
    );
    expect(registered).toContain(TrainingProgramVersionsController);
    expect(Reflect.getMetadata(PATH_METADATA, TrainingProgramVersionsController)).toBe(
      'training-programs',
    );
  });

  it.each([
    ['findVersions', ':programId/versions', RequestMethod.GET],
    ['findPublishedVersions', ':programId/published-versions', RequestMethod.GET],
    ['createNextDraft', ':programId/versions/drafts', RequestMethod.POST],
    ['findVersion', ':programId/versions/:versionId', RequestMethod.GET],
    ['findDraftContent', ':programId/versions/:versionId/draft-content', RequestMethod.GET],
    ['saveDraftContent', ':programId/versions/:versionId/draft-content', RequestMethod.PATCH],
    ['updateDraftVersion', ':programId/versions/:versionId', RequestMethod.PATCH],
    ['publishVersion', ':programId/versions/:versionId/publish', RequestMethod.POST],
    [
      'publishReviewedVersion',
      ':programId/versions/:versionId/publish-reviewed',
      RequestMethod.POST,
    ],
  ] as const)('preserves route metadata for %s', (handler, path, method) => {
    const action = TrainingProgramVersionsController.prototype[handler];
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(method);
    expect(Reflect.getMetadata('swagger/apiOperation', action)).toMatchObject({
      operationId: `TrainingProgramVersionsController_${handler}`,
      tags: ['Training Programs'],
    });
    const readOverride = method === RequestMethod.GET;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', action)).toBe(
      readOverride ? 60 : undefined,
    );
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', action)).toBe(
      readOverride ? 60_000 : undefined,
    );
    const key = Reflect.getMetadata(
      'THROTTLER:KEY_GENERATORdefault',
      action,
    ) as ThrottlerGenerateKeyFunction;
    for (const tracker of ['127.0.0.1', '2001:db8::1']) {
      expect(key({} as ExecutionContext, tracker, 'default')).toBe(
        createHash('sha256')
          .update(`TrainingProgramVersionsController-${handler}-default-${tracker}`)
          .digest('hex'),
      );
    }
  });

  it('publishes with HTTP 200 rather than default POST 201', () => {
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        Object.getOwnPropertyDescriptor(
          TrainingProgramVersionsController.prototype,
          'publishVersion',
        )?.value,
      ),
    ).toBe(200);
  });
});
