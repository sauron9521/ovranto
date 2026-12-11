import { createHash } from 'node:crypto';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ExerciseTrainerAccessAuthorizationPolicy } from '../../policies/exercise-trainer-access-authorization.policy.js';
import { ExercisesModule } from '#core/exercises/exercises.module';
import { ExerciseTrainerAccessController } from '../../controllers/exercise-trainer-access.controller.js';
import { AthleteExercisesApiModule } from '../../athlete-exercises-api.module.js';

describe('AthleteExercisesApiModule controller registry', () => {
  it('owns the authenticated trainer-access controller and imports the feature', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AthleteExercisesApiModule)).toEqual([
      ExerciseTrainerAccessController,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AthleteExercisesApiModule)).toEqual([
      ExercisesModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AthleteExercisesApiModule)).toEqual([
      ExerciseTrainerAccessAuthorizationPolicy,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, ExercisesModule)).not.toContain(
      ExerciseTrainerAccessController,
    );
    expect(
      Reflect.getMetadata('authentication:route', ExerciseTrainerAccessController),
    ).toMatchObject({ public: false });
    const adminCookieRoute = Reflect.getMetadata(
      ADMIN_COOKIE_ROUTE,
      ExerciseTrainerAccessController,
    );
    expect(adminCookieRoute).toBeUndefined();
    expect(ExerciseTrainerAccessController.name).toBe('ExerciseTrainerAccessController');
    expect(Reflect.getMetadata(PATH_METADATA, ExerciseTrainerAccessController)).toBe(
      'exercises/:id/trainer-access',
    );
  });

  it.each([
    ['list', RequestMethod.GET, '/', undefined],
    ['grant', RequestMethod.POST, '/', 200],
    ['revoke', RequestMethod.DELETE, ':trainerId', 204],
  ] as const)('preserves %s route, status and global rate limit', (name, method, path, status) => {
    const handler = ExerciseTrainerAccessController.prototype[name];
    expect(handler.name).toBe(name);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(status);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBeUndefined();
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBeUndefined();
  });

  it('registers exactly the three existing handlers', () => {
    expect(
      Object.getOwnPropertyNames(ExerciseTrainerAccessController.prototype).filter(
        (name) => name !== 'constructor',
      ),
    ).toEqual(['list', 'grant', 'revoke']);
  });

  it.each([
    ['list', undefined],
    ['grant', undefined],
    ['revoke', undefined],
  ] as const)('pins %s operation identity and throttler bucket', (name, limit) => {
    const handler = ExerciseTrainerAccessController.prototype[name];
    expect(Reflect.getMetadata('swagger/apiOperation', handler)).toMatchObject({
      operationId: `ExerciseTrainerAccessController_${name}`,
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
        createHash('sha256')
          .update(`ExerciseTrainerAccessController-${name}-default-${tracker}`)
          .digest('hex'),
      );
    }
  });
});
