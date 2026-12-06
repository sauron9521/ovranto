import { createHash } from 'node:crypto';
import { HttpStatus, RequestMethod, type ExecutionContext } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';

import { TrainerTrainingProgramAssignmentsController } from '../../controllers/training-program-assignments.controller.js';
import { TrainingProgramSetsController } from '../../controllers/training-program-sets.controller.js';
import { TrainingProgramExercisesController } from '../../controllers/training-program-exercises.controller.js';
import { TrainingProgramWorkoutsController } from '../../controllers/training-program-workouts.controller.js';
import { TrainingProgramVersionsController } from '../../controllers/training-program-versions.controller.js';
import { TrainingProgramsController } from '../../controllers/training-programs.controller.js';
import { TrainerTrainingProgramsApiModule } from '../../trainer-training-programs-api.module.js';

describe('TrainerTrainingProgramsApiModule controller registry', () => {
  it('registers the assignment commands, program CRUD, version, workout, exercise and set controllers in the Trainer leaf', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TrainerTrainingProgramsApiModule),
    ).toEqual([
      TrainerTrainingProgramAssignmentsController,
      TrainingProgramsController,
      TrainingProgramVersionsController,
      TrainingProgramWorkoutsController,
      TrainingProgramExercisesController,
      TrainingProgramSetsController,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, TrainerTrainingProgramAssignmentsController)).toBe(
      'training-programs',
    );
    expect(
      Object.getOwnPropertyNames(TrainerTrainingProgramAssignmentsController.prototype),
    ).toEqual(['constructor', 'cancelAssignment', 'assignVersionToAthlete']);
  });

  it.each([
    ['cancelAssignment', 'assignments/:assignmentId/cancel', HttpStatus.OK],
    ['assignVersionToAthlete', ':programId/versions/:versionId/assignments', undefined],
  ] as const)(
    'preserves the POST route and operation identity for %s',
    (name, path, explicitStatus) => {
      const handler = TrainerTrainingProgramAssignmentsController.prototype[name];
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(explicitStatus);
      expect(Reflect.getMetadata('swagger/apiOperation', handler)).toMatchObject({
        operationId: `TrainingProgramAssignmentsController_${name}`,
        tags: ['Training Programs'],
      });
      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBeUndefined();
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBeUndefined();
      const key = Reflect.getMetadata(
        'THROTTLER:KEY_GENERATORdefault',
        handler,
      ) as ThrottlerGenerateKeyFunction;
      for (const tracker of ['127.0.0.1', '2001:db8::1']) {
        expect(key({} as ExecutionContext, tracker, 'default')).toBe(
          createHash('sha256')
            .update(`TrainingProgramAssignmentsController-${name}-default-${tracker}`)
            .digest('hex'),
        );
      }
    },
  );
  it.each([
    ['create', RequestMethod.POST, '/', undefined],
    ['findMany', RequestMethod.GET, '/', 60],
    ['findOne', RequestMethod.GET, ':programId', 60],
    ['archive', RequestMethod.DELETE, ':programId', undefined],
  ] as const)('preserves program %s route and operation identity', (name, method, path, limit) => {
    const handler = TrainingProgramsController.prototype[name];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata('swagger/apiOperation', handler)).toMatchObject({
      operationId: `TrainingProgramsController_${name}`,
      tags: ['Training Programs'],
    });
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(limit);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(limit ? 60_000 : undefined);
    const key = Reflect.getMetadata(
      'THROTTLER:KEY_GENERATORdefault',
      handler,
    ) as ThrottlerGenerateKeyFunction;
    expect(key({} as ExecutionContext, '127.0.0.1', 'default')).toBe(
      createHash('sha256')
        .update(`TrainingProgramsController-${name}-default-127.0.0.1`)
        .digest('hex'),
    );
  });
});
