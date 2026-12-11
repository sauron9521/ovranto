import { createHash } from 'node:crypto';
import { HttpStatus, RequestMethod, type ExecutionContext } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainingProgramsModule } from '#core/training-programs/training-programs.module';
import { AssignmentCompletionAuthorizationPolicy } from '../../policies/assignment-completion-authorization.policy.js';
import { AthleteTrainingProgramAssignmentsController } from '../../controllers/athlete-training-program-assignments.controller.js';
import { AthleteTrainingProgramsApiModule } from '../../athlete-training-programs-api.module.js';

describe('AthleteTrainingProgramsApiModule controller registry', () => {
  it('registers only the assignment completion controller in the Athlete leaf', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AthleteTrainingProgramsApiModule),
    ).toEqual([AthleteTrainingProgramAssignmentsController]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AthleteTrainingProgramsApiModule)).toEqual([
      TrainingProgramsModule,
      ApiAuthorizationModule,
    ]);
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AthleteTrainingProgramsApiModule),
    ).toEqual([AssignmentCompletionAuthorizationPolicy]);
    expect(Reflect.getMetadata(PATH_METADATA, AthleteTrainingProgramAssignmentsController)).toBe(
      'training-programs',
    );
    expect(
      Object.getOwnPropertyNames(AthleteTrainingProgramAssignmentsController.prototype),
    ).toEqual(['constructor', 'completeAssignment']);
  });

  it('preserves the POST route and operation identity for completion', () => {
    const name = 'completeAssignment';
    const handler = AthleteTrainingProgramAssignmentsController.prototype[name];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('assignments/:assignmentId/complete');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(HttpStatus.OK);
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
