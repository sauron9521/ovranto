import { createHash } from 'node:crypto';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutsModule } from '#core/workouts/workouts.module';
import { WorkoutEditAuthorizationPolicy } from '../../policies/workout-edit-authorization.policy.js';
import { WorkoutCreationAuthorizationPolicy } from '../../policies/workout-creation-authorization.policy.js';
import { WorkoutLifecycleAuthorizationPolicy } from '../../policies/workout-lifecycle-authorization.policy.js';
import { WorkoutReadAuthorizationPolicy } from '../../policies/workout-read-authorization.policy.js';
import { WorkoutsController } from '../../controllers/workouts.controller.js';
import { AthleteWorkoutsApiModule } from '../../athlete-workouts-api.module.js';

describe('AthleteWorkoutsApiModule controller registry', () => {
  it('registers only the workouts controller at the existing prefix', () => {
    const controllers: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      AthleteWorkoutsApiModule,
    );
    expect(controllers).toEqual([WorkoutsController]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AthleteWorkoutsApiModule)).toEqual([
      WorkoutsModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AthleteWorkoutsApiModule)).toEqual([
      WorkoutReadAuthorizationPolicy,
      WorkoutLifecycleAuthorizationPolicy,
      WorkoutCreationAuthorizationPolicy,
      WorkoutEditAuthorizationPolicy,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, WorkoutsController)).toBe('workouts');
  });

  it.each([
    ['create', RequestMethod.POST, '/', undefined],
    ['findMany', RequestMethod.GET, '/', 60],
    ['findOne', RequestMethod.GET, ':id', 60],
    ['exportCompleted', RequestMethod.GET, ':id/export', 60],
    ['update', RequestMethod.PATCH, ':id', undefined],
    ['start', RequestMethod.POST, ':id/start', undefined],
    ['updateSet', RequestMethod.PATCH, ':id/sets/:setId', 120],
    ['complete', RequestMethod.POST, ':id/complete', undefined],
    ['cancel', RequestMethod.POST, ':id/cancel', undefined],
    ['createFromProgram', RequestMethod.POST, 'from-program', undefined],
    ['createFromTemplate', RequestMethod.POST, 'from-template', undefined],
    ['createFromSharedTemplate', RequestMethod.POST, 'from-shared-template', undefined],
  ] as const)('preserves %s route and operation identity', (name, method, path, limit) => {
    const handler = WorkoutsController.prototype[name];
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata('swagger/apiOperation', handler)).toMatchObject({
      operationId: `WorkoutsController_${name}`,
      tags: ['Workouts'],
    });
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(limit);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(
      limit === undefined ? undefined : 60_000,
    );
    const key = Reflect.getMetadata(
      'THROTTLER:KEY_GENERATORdefault',
      handler,
    ) as ThrottlerGenerateKeyFunction;
    for (const tracker of ['127.0.0.1', '2001:db8::1']) {
      expect(key({} as ExecutionContext, tracker, 'default')).toBe(
        createHash('sha256').update(`WorkoutsController-${name}-default-${tracker}`).digest('hex'),
      );
    }
  });

  it('preserves 200 for lifecycle transitions and default 201 for creation', () => {
    const controller = WorkoutsController.prototype;
    for (const name of ['start', 'complete', 'cancel'] as const) {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, controller[name])).toBe(200);
    }
    for (const name of [
      'create',
      'createFromProgram',
      'createFromTemplate',
      'createFromSharedTemplate',
    ] as const) {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, controller[name])).toBeUndefined();
    }
  });

  it('registers eleven unique verb/path pairs', () => {
    const routes = Object.getOwnPropertyNames(WorkoutsController.prototype)
      .filter((name) => name !== 'constructor')
      .map((name) => {
        const handler = Object.getOwnPropertyDescriptor(WorkoutsController.prototype, name)
          ?.value as (...args: unknown[]) => unknown;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
        return `${method}:workouts/${path}`;
      });
    expect(routes).toHaveLength(12);
    expect(new Set(routes).size).toBe(routes.length);
  });
});
