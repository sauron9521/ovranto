import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ExerciseActorAuthorizationPolicy } from '../../policies/exercise-actor-authorization.policy.js';
import { createHash } from 'node:crypto';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { ExercisesController } from '../../controllers/exercises.controller.js';
import { ExercisesModule } from '#core/exercises/exercises.module';
import { SharedExercisesApiModule } from '../../shared-exercises-api.module.js';

describe('SharedExercisesApiModule controller registry', () => {
  const controllers = [ExercisesController];

  it('owns the mutation controller and imports the existing business module', () => {
    const registered: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      SharedExercisesApiModule,
    );
    expect(registered).toEqual(controllers);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, ExercisesModule)).toEqual([]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, SharedExercisesApiModule)).toEqual([
      ExercisesModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SharedExercisesApiModule)).toEqual([
      ExerciseActorAuthorizationPolicy,
    ]);
    // Preserve the default authenticated guard, without a public/optional override.
    expect(Reflect.getMetadata('authentication:route', ExercisesController)).toBeUndefined();
    expect(Reflect.getMetadata(PATH_METADATA, ExercisesController)).toBe('exercises');
  });

  it('registers exactly three unique HTTP verb/path combinations', () => {
    const routes = controllers.flatMap((controller) => {
      const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string;
      return Object.getOwnPropertyNames(controller.prototype)
        .filter((name) => name !== 'constructor')
        .map((name) => {
          const action = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as (
            ...args: unknown[]
          ) => unknown;
          const method = Reflect.getMetadata(METHOD_METADATA, action) as RequestMethod | undefined;
          const path = Reflect.getMetadata(PATH_METADATA, action) as string | undefined;
          expect(method, `Missing method on ${controller.name}.${name}`).toBeDefined();
          expect(path, `Missing path on ${controller.name}.${name}`).toBeDefined();
          return `${method}:${prefix}/${path}`;
        });
    });
    expect(routes).toHaveLength(3);
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes).toContain(`${RequestMethod.POST}:exercises//`);
    expect(routes).toContain(`${RequestMethod.PATCH}:exercises/:id`);
    expect(routes).toContain(`${RequestMethod.DELETE}:exercises/:id`);
  });

  it.each([
    ['create', undefined],
    ['update', undefined],
    ['archive', undefined],
  ] as const)('pins %s operation identity and throttler bucket', (name, limit) => {
    const handler = ExercisesController.prototype[name];
    expect(Reflect.getMetadata('authentication:route', handler)).toBeUndefined();
    expect(Reflect.getMetadata('swagger/apiOperation', handler)).toMatchObject({
      operationId: `ExercisesController_${name}`,
      tags: ['Exercises'],
    });
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(limit);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(
      limit === undefined ? undefined : 60_000,
    );
    const generateKey = Reflect.getMetadata(
      'THROTTLER:KEY_GENERATORdefault',
      handler,
    ) as ThrottlerGenerateKeyFunction;
    expect(generateKey).toBeTypeOf('function');
    const moved = {
      getClass: () => class RenamedController {},
      getHandler: () => function renamedHandler() {},
    } as unknown as ExecutionContext;
    for (const tracker of ['127.0.0.1', '2001:db8::1']) {
      expect(generateKey(moved, tracker, 'default')).toBe(
        createHash('sha256').update(`ExercisesController-${name}-default-${tracker}`).digest('hex'),
      );
    }
  });
});
