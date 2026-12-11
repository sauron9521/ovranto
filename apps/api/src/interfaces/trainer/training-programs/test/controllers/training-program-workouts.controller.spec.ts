import { createHash } from 'node:crypto';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { TrainingProgramWorkoutsController } from '../../controllers/training-program-workouts.controller.js';
import { TrainerTrainingProgramsApiModule } from '../../trainer-training-programs-api.module.js';
import {
  TrainingProgramsService,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';

describe('TrainingProgramWorkoutsController', () => {
  const service = {
    createWorkout: vi.fn(),
    duplicateWorkout: vi.fn(),
    updateWorkout: vi.fn(),
    deleteWorkout: vi.fn(),
  };
  const actor: TrainingProgramActor = { id: 'trainer-1', role: 'TRAINER' };
  const authorization = { authorize: vi.fn() };
  let controller: TrainingProgramWorkoutsController;

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new TrainingProgramWorkoutsController(
      service as unknown as TrainingProgramsService,
      authorization as never,
    );
  });

  it('delegates workout creation with actor and original DTO', async () => {
    const body = { title: 'Upper body', weekNumber: 1, dayNumber: 1 };
    const created = { id: 'workout-1' };
    service.createWorkout.mockResolvedValue(created);

    await expect(
      controller.createWorkout(
        'program-1',
        'version-1',
        { ...actor, role: 'TRAINER', realm: 'ordinary' },
        body,
      ),
    ).resolves.toBe(created);
    expect(service.createWorkout).toHaveBeenCalledWith(actor, 'program-1', 'version-1', body);
  });

  it('delegates duplication with actor and destination', async () => {
    const body = { weekNumber: 2, dayNumber: 1 };
    service.duplicateWorkout.mockResolvedValue({ id: 'version-1' });
    await expect(
      controller.duplicateWorkout(
        'program-1',
        'version-1',
        'workout-1',
        { ...actor, role: 'TRAINER', realm: 'ordinary' },
        body,
      ),
    ).resolves.toEqual({ id: 'version-1' });
    expect(service.duplicateWorkout).toHaveBeenCalledExactlyOnceWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
      body,
    );
  });

  it('delegates workout update with all identifiers and DTO', async () => {
    const body = { title: 'Updated upper body' };
    service.updateWorkout.mockResolvedValue({ id: 'workout-1', ...body });

    await expect(
      controller.updateWorkout(
        'program-1',
        'version-1',
        'workout-1',
        { ...actor, role: 'TRAINER', realm: 'ordinary' },
        body,
      ),
    ).resolves.toMatchObject(body);
    expect(service.updateWorkout).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
      body,
    );
  });

  it('delegates workout removal without losing actor scope', async () => {
    service.deleteWorkout.mockResolvedValue({ id: 'workout-1' });

    await expect(
      controller.deleteWorkout('program-1', 'version-1', 'workout-1', {
        ...actor,
        role: 'TRAINER',
        realm: 'ordinary',
      }),
    ).resolves.toEqual({ id: 'workout-1' });
    expect(service.deleteWorkout).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
    );
  });

  it('preserves workout controller registration and route prefix', () => {
    const registered: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      TrainerTrainingProgramsApiModule,
    );
    expect(registered).toContain(TrainingProgramWorkoutsController);
    expect(Reflect.getMetadata(PATH_METADATA, TrainingProgramWorkoutsController)).toBe(
      'training-programs',
    );
  });

  it.each([
    [
      'duplicateWorkout',
      ':programId/versions/:versionId/workouts/:workoutId/duplicate',
      RequestMethod.POST,
    ],
    ['createWorkout', ':programId/versions/:versionId/workouts', RequestMethod.POST],
    ['updateWorkout', ':programId/versions/:versionId/workouts/:workoutId', RequestMethod.PATCH],
    ['deleteWorkout', ':programId/versions/:versionId/workouts/:workoutId', RequestMethod.DELETE],
  ] as const)('preserves method and path for %s', (handler, path, method) => {
    const action = TrainingProgramWorkoutsController.prototype[handler];
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(method);
    expect(Reflect.getMetadata('swagger/apiOperation', action)).toMatchObject({
      operationId: `TrainingProgramWorkoutsController_${handler}`,
      tags: ['Training Programs'],
    });
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', action)).toBeUndefined();
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', action)).toBeUndefined();
    const key = Reflect.getMetadata(
      'THROTTLER:KEY_GENERATORdefault',
      action,
    ) as ThrottlerGenerateKeyFunction;
    for (const tracker of ['127.0.0.1', '2001:db8::1']) {
      expect(key({} as ExecutionContext, tracker, 'default')).toBe(
        createHash('sha256')
          .update(`TrainingProgramWorkoutsController-${handler}-default-${tracker}`)
          .digest('hex'),
      );
    }
  });
});
