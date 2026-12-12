import { TrainingProgramsModule } from '#core/training-programs/training-programs.module';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { SharedAssignmentReadAuthorizationPolicy } from '../../policies/shared-assignment-read-authorization.policy.js';
import { createHash } from 'node:crypto';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';

import { SharedTrainingProgramAssignmentsController } from '../../controllers/shared-training-program-assignments.controller.js';
import { SharedTrainingProgramsApiModule } from '../../shared-training-programs-api.module.js';

describe('SharedTrainingProgramsApiModule controller registry', () => {
  it('registers only the assignment read controller in the Shared leaf', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, SharedTrainingProgramsApiModule),
    ).toEqual([SharedTrainingProgramAssignmentsController]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, SharedTrainingProgramsApiModule)).toEqual([
      TrainingProgramsModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SharedTrainingProgramsApiModule)).toEqual(
      [SharedAssignmentReadAuthorizationPolicy],
    );
    expect(Reflect.getMetadata(PATH_METADATA, SharedTrainingProgramAssignmentsController)).toBe(
      'training-programs',
    );
    expect(
      Object.getOwnPropertyNames(SharedTrainingProgramAssignmentsController.prototype),
    ).toEqual(['constructor', 'findManyAssignments', 'findOneAssignment']);
  });

  it.each([
    ['findManyAssignments', 'assignments'],
    ['findOneAssignment', 'assignments/:assignmentId'],
  ] as const)('preserves the GET route and operation identity for %s', (name, path) => {
    const handler = SharedTrainingProgramAssignmentsController.prototype[name];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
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
  });
});
