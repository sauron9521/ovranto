import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AccountOwnerAuthorizationPolicy } from '../../policies/account-owner-authorization.policy.js';
import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

import { UsersController } from '../../controllers/users.controller.js';
import { AccountsModule } from '#core/accounts/accounts.module';
import { SharedAccountsApiModule } from '../../shared-accounts-api.module.js';

describe('SharedAccountsApiModule controller registry', () => {
  const controllers = [UsersController];

  it('owns the shared controller and imports the feature provider', () => {
    const registered: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      SharedAccountsApiModule,
    );
    expect(registered).toEqual(controllers);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SharedAccountsApiModule)).toEqual([
      AccountOwnerAuthorizationPolicy,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, UsersController)).toBe('users');
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AccountsModule)).not.toContain(
      UsersController,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, SharedAccountsApiModule)).toEqual([
      AccountsModule,
      ApiAuthorizationModule,
    ]);
  });

  it.each([
    [UsersController, 'myCapabilities', RequestMethod.GET, 'me/capabilities'],
    [UsersController, 'me', RequestMethod.GET, 'me'],
    [UsersController, 'updateMe', RequestMethod.PATCH, 'me'],
    [UsersController, 'updatePreferences', RequestMethod.PATCH, 'me/preferences'],
    [UsersController, 'myWorkoutPreferences', RequestMethod.GET, 'me/preferences/workouts'],
    [UsersController, 'updateWorkoutPreferences', RequestMethod.PATCH, 'me/preferences/workouts'],
    [
      UsersController,
      'initializeWorkoutPreferences',
      RequestMethod.POST,
      'me/preferences/workouts/initialize',
    ],
    [UsersController, 'uploadAvatar', RequestMethod.POST, 'me/avatar'],
    [UsersController, 'deleteAvatar', RequestMethod.DELETE, 'me/avatar'],
  ] as const)('preserves %s.%s HTTP method and route', (controller, name, method, path) => {
    const handler = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as (
      ...args: unknown[]
    ) => unknown;
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
  });

  it('preserves explicit 200 for avatar mutations and the 5/min rate limit', () => {
    const methods = UsersController.prototype;
    for (const name of ['uploadAvatar', 'deleteAvatar'] as const) {
      const method = Object.getOwnPropertyDescriptor(methods, name)?.value;
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(200);
      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', method)).toBe(5);
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', method)).toBe(60_000);
    }
  });

  it('has nine unique HTTP method/path pairs', () => {
    const routes = controllers.flatMap((controller) => {
      const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
      return Object.getOwnPropertyNames(controller.prototype)
        .filter((name) => name !== 'constructor')
        .map((name) => {
          const handler = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as (
            ...args: unknown[]
          ) => unknown;
          const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
          const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
          expect(method, `Missing HTTP method on ${controller.name}.${name}`).toBeDefined();
          expect(path, `Missing HTTP route on ${controller.name}.${name}`).toBeDefined();
          return `${method}:${base}/${path}`;
        });
    });
    expect(routes).toHaveLength(9);
    expect(new Set(routes).size).toBe(routes.length);
  });
});
