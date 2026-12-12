import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { TrainingProgramExercisesController } from '../../controllers/training-program-exercises.controller.js';
import { TrainerTrainingProgramsApiModule } from '../../trainer-training-programs-api.module.js';
import {
  TrainingProgramsService,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';

describe('TrainingProgramExercisesController', () => {
  const service = {
    addExercise: vi.fn(),
    reorderExercises: vi.fn(),
    updateExercise: vi.fn(),
    removeExercise: vi.fn(),
  };
  const actor: TrainingProgramActor = { id: 'trainer-1', role: 'TRAINER' };
  const authorization = { authorize: vi.fn() };
  let controller: TrainingProgramExercisesController;

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new TrainingProgramExercisesController(
      service as unknown as TrainingProgramsService,
      authorization as never,
    );
  });

  it('should add an exercise', async () => {
    const body = {
      exerciseId: 'exercise-1',
      notes: 'Keep controlled tempo',
    };

    service.addExercise.mockResolvedValue({ id: 'program-exercise-1' });

    await controller.addExercise(
      'program-1',
      'version-1',
      'workout-1',
      { ...actor, role: 'TRAINER', realm: 'ordinary' },
      body,
    );

    expect(service.addExercise).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
      body,
    );
  });

  it('delegates exercise reordering with original input', async () => {
    const body = { exerciseIds: ['exercise-a', 'exercise-b'] };
    service.reorderExercises.mockResolvedValue({ id: 'version-1' });
    await controller.reorderExercises(
      'program-1',
      'version-1',
      'workout-1',
      { ...actor, role: 'TRAINER', realm: 'ordinary' },
      body,
    );
    expect(service.reorderExercises).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
      body,
    );
  });

  it('delegates exercise updates with all ids and actor', async () => {
    const body = { notes: 'Slow eccentric' };
    service.updateExercise.mockResolvedValue({ id: 'version-1' });
    await controller.updateExercise(
      'program-1',
      'version-1',
      'workout-1',
      'exercise-1',
      { ...actor, role: 'TRAINER', realm: 'ordinary' },
      body,
    );
    expect(service.updateExercise).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
      'exercise-1',
      body,
    );
  });

  it('delegates exercise removal without changing the actor', async () => {
    service.removeExercise.mockResolvedValue({ id: 'version-1' });
    await controller.removeExercise('program-1', 'version-1', 'workout-1', 'exercise-1', {
      ...actor,
      role: 'TRAINER',
      realm: 'ordinary',
    });
    expect(service.removeExercise).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      'workout-1',
      'exercise-1',
    );
  });

  it('preserves exercise controller registration and route prefix', () => {
    const controllers: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      TrainerTrainingProgramsApiModule,
    );
    expect(controllers).toContain(TrainingProgramExercisesController);
    expect(Reflect.getMetadata(PATH_METADATA, TrainingProgramExercisesController)).toBe(
      'training-programs',
    );
  });

  it.each([
    [
      'addExercise',
      ':programId/versions/:versionId/workouts/:workoutId/exercises',
      RequestMethod.POST,
    ],
    [
      'reorderExercises',
      ':programId/versions/:versionId/workouts/:workoutId/exercises/reorder',
      RequestMethod.PATCH,
    ],
    [
      'updateExercise',
      ':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId',
      RequestMethod.PATCH,
    ],
    [
      'removeExercise',
      ':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId',
      RequestMethod.DELETE,
    ],
  ] as const)('preserves route metadata for %s', (handler, path, method) => {
    const action = TrainingProgramExercisesController.prototype[handler];
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(method);
  });
  it('registers literal reorder before the exercise ID route', () => {
    const handlers = Object.getOwnPropertyNames(TrainingProgramExercisesController.prototype);
    expect(handlers.indexOf('reorderExercises')).toBeGreaterThanOrEqual(0);
    expect(handlers.indexOf('updateExercise')).toBeGreaterThan(
      handlers.indexOf('reorderExercises'),
    );
  });
});
