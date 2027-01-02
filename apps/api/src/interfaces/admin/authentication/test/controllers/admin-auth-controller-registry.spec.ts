import { AuthorizationGuard } from '@nestjs/authorization';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AdminSessionAuthorizationPolicy } from '../../policies/admin-session-authorization.policy.js';
import { createHash } from 'node:crypto';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import type { ThrottlerGenerateKeyFunction } from '@nestjs/throttler';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { AdminSessionsController } from '../../controllers/admin-sessions.controller.js';
import { AdminMfaController } from '../../controllers/admin-mfa.controller.js';
import { AdminSignOutController } from '../../controllers/admin-sign-out.controller.js';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';
import { AdminAuthController } from '../../controllers/admin-auth.controller.js';
import { AdminAuthenticationApiModule } from '../../admin-authentication-api.module.js';

describe('AdminAuthenticationApiModule controller registry', () => {
  it('owns the Admin login route with the existing origin guard, no-store, budget and legacy identity', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AdminAuthenticationApiModule)).toEqual([
      AdminAuthController,
      AdminSessionsController,
      AdminSignOutController,
      AdminMfaController,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AdminAuthenticationApiModule)).toEqual([
      AuthenticationModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AdminAuthenticationApiModule)).toContain(
      AdminSessionAuthorizationPolicy,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AuthenticationModule)).not.toContain(
      AdminAuthController,
    );
    expect(Reflect.getMetadata(PATH_METADATA, AdminAuthController)).toBe('auth');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, AdminAuthController)).toContain(
      AuthNoStoreInterceptor,
    );
    expect(Object.getOwnPropertyNames(AdminAuthController.prototype)).toEqual([
      'constructor',
      'adminSignIn',
    ]);
    const handler = Object.getOwnPropertyDescriptor(
      AdminAuthController.prototype,
      'adminSignIn',
    )?.value;
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('admin-login');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(200);
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(AdminOriginGuard);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(3);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
    const generateKey = Reflect.getMetadata(
      'THROTTLER:KEY_GENERATORdefault',
      handler,
    ) as ThrottlerGenerateKeyFunction;
    const moved = {
      getClass: () => class RenamedController {},
      getHandler: () => function renamedHandler() {},
    } as unknown as ExecutionContext;
    for (const tracker of ['127.0.0.1', '2001:db8::1']) {
      expect(generateKey(moved, tracker, 'default')).toBe(
        createHash('sha256').update(`AuthController-adminSignIn-default-${tracker}`).digest('hex'),
      );
    }
  });

  it('owns the three Admin session operations in the Admin leaf', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AuthenticationModule)).not.toContain(
      AdminSessionsController,
    );
    expect(Reflect.getMetadata(PATH_METADATA, AdminSessionsController)).toBe('auth');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, AdminSessionsController)).toContain(
      AuthNoStoreInterceptor,
    );
    expect(Object.getOwnPropertyNames(AdminSessionsController.prototype)).toEqual([
      'constructor',
      'adminSession',
      'revokeAdminSessions',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, AdminSignOutController)).toBe('auth');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, AdminSignOutController)).toContain(
      AuthNoStoreInterceptor,
    );
    expect(Object.getOwnPropertyNames(AdminSignOutController.prototype)).toEqual([
      'constructor',
      'adminSignOut',
    ]);
  });

  it.each([
    [AdminSessionsController, 'adminSession', RequestMethod.GET, 'admin-session', undefined, true],
    [
      AdminSessionsController,
      'revokeAdminSessions',
      RequestMethod.POST,
      'admin-sessions/revoke-all',
      204,
      true,
    ],
    [AdminSignOutController, 'adminSignOut', RequestMethod.POST, 'admin-sign-out', 204, false],
  ] as const)(
    '%s preserves %s route, guards, cookie marker and inherited rate budget',
    (controller, name, method, path, status, privileged) => {
      const handler = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value;
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(status);
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual(
        privileged
          ? [AdminOriginGuard, AdminSessionPurposeGuard, AuthorizationGuard]
          : [AdminOriginGuard],
      );
      expect(Reflect.getMetadata(ADMIN_COOKIE_ROUTE, handler)).toBe(privileged ? true : undefined);
      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBeUndefined();
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBeUndefined();
      const generateKey = Reflect.getMetadata(
        'THROTTLER:KEY_GENERATORdefault',
        handler,
      ) as ThrottlerGenerateKeyFunction;
      const moved = {
        getClass: () => class RenamedController {},
        getHandler: () => function renamedHandler() {},
      } as unknown as ExecutionContext;
      for (const tracker of ['127.0.0.1', '2001:db8::1']) {
        expect(generateKey(moved, tracker, 'default')).toBe(
          createHash('sha256')
            .update(`SessionsController-${name}-default-${tracker}`)
            .digest('hex'),
        );
      }
    },
  );
});
