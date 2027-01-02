import { AuthorizationGuard } from '@nestjs/authorization';
import { AdminSessionAuthorizationPolicy } from '#interfaces/admin/authentication/policies/admin-session-authorization.policy';
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { RequestMethod, VERSION_NEUTRAL } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { HttpMetricsController } from '#common/http-metrics/http-metrics.controller';
import { HealthController } from '#infra/health/health.controller';
import { HealthModule } from '#infra/health/health.module';
import { AdminAuthenticationApiModule } from '#interfaces/admin/authentication/admin-authentication-api.module';
import { AdminAuthController } from '#interfaces/admin/authentication/controllers/admin-auth.controller';
import { AdminMfaController } from '#interfaces/admin/authentication/controllers/admin-mfa.controller';
import { AdminSessionsController } from '#interfaces/admin/authentication/controllers/admin-sessions.controller';
import { AdminSignOutController } from '#interfaces/admin/authentication/controllers/admin-sign-out.controller';
import { PublicAccountsApiModule } from '#interfaces/public/accounts/public-accounts-api.module';
import { AvatarPublicController } from '#interfaces/public/accounts/controllers/avatar-public.controller';
import { PublicAuthenticationApiModule } from '#interfaces/public/authentication/public-authentication-api.module';
import { AuthController } from '#interfaces/public/authentication/controllers/auth.controller';
import { EmailVerificationController } from '#interfaces/public/authentication/controllers/email-verification.controller';
import { PasswordResetController } from '#interfaces/public/authentication/controllers/password-reset.controller';
import { SignOutController } from '#interfaces/public/authentication/controllers/sign-out.controller';
import { TokensController } from '#interfaces/public/authentication/controllers/tokens.controller';
import { PublicExercisesApiModule } from '#interfaces/public/exercises/public-exercises-api.module';
import { PublicExercisesController } from '#interfaces/public/exercises/controllers/public-exercises.controller';

const authPublic = Symbol.for('@nestjs/authentication:public');
const anyone = 'authorization:can-anyone';
const can = 'authorization:can';

type Access =
  | 'credential-flow'
  | 'public-resource'
  | 'optional-catalog'
  | 'admin-credential-flow'
  | 'admin-session'
  | 'health'
  | 'metrics-token';

type ControllerType = { name: string; prototype: object };

const routes: readonly [ControllerType, string, Access, string][] = [
  [AvatarPublicController, 'get', 'public-resource', 'AvatarPublicController_get'],
  [AuthController, 'signUp', 'credential-flow', 'AuthController_signUp'],
  [AuthController, 'signIn', 'credential-flow', 'AuthController_signIn'],
  [
    EmailVerificationController,
    'verifyEmail',
    'credential-flow',
    'EmailVerificationController_verifyEmail',
  ],
  [PasswordResetController, 'forgot', 'credential-flow', 'PasswordResetController_forgot'],
  [PasswordResetController, 'reset', 'credential-flow', 'PasswordResetController_reset'],
  [SignOutController, 'signOut', 'credential-flow', 'SessionsController_signOut'],
  [TokensController, 'issue', 'credential-flow', 'TokensController_issue'],
  [TokensController, 'refresh', 'credential-flow', 'TokensController_refresh'],
  [TokensController, 'revoke', 'credential-flow', 'TokensController_revoke'],
  [PublicExercisesController, 'findMany', 'optional-catalog', 'ExercisesController_findMany'],
  [PublicExercisesController, 'findOne', 'optional-catalog', 'ExercisesController_findOne'],
  [
    PublicExercisesController,
    'listMuscleGroups',
    'optional-catalog',
    'ExercisesController_listMuscleGroups',
  ],
  [
    PublicExercisesController,
    'listEquipment',
    'optional-catalog',
    'ExercisesController_listEquipment',
  ],
  [AdminAuthController, 'adminSignIn', 'admin-credential-flow', 'AuthController_adminSignIn'],
  [AdminMfaController, 'confirmTotp', 'admin-credential-flow', 'AdminMfaController_confirmTotp'],
  [
    AdminSignOutController,
    'adminSignOut',
    'admin-credential-flow',
    'SessionsController_adminSignOut',
  ],
  [AdminSessionsController, 'adminSession', 'admin-session', 'SessionsController_adminSession'],
  [
    AdminSessionsController,
    'revokeAdminSessions',
    'admin-session',
    'SessionsController_revokeAdminSessions',
  ],
  [HealthController, 'liveness', 'health', 'HealthController_liveness'],
  [HealthController, 'readiness', 'health', 'HealthController_readiness'],
  [HttpMetricsController, 'metrics', 'metrics-token', ''],
];

function handler(controller: ControllerType, name: string): object {
  return Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as object;
}

function registeredRoutes(controller: ControllerType): string[] {
  return Object.getOwnPropertyNames(controller.prototype)
    .filter(
      (name) =>
        name !== 'constructor' && Reflect.hasMetadata(METHOD_METADATA, handler(controller, name)),
    )
    .map((name) => controller.name + '.' + name);
}

describe('AUTHZ07 public, operational and Admin Auth route classification', () => {
  it('pins all registered leaf controllers and their complete handler inventory', () => {
    const modules = [
      PublicAccountsApiModule,
      PublicAuthenticationApiModule,
      PublicExercisesApiModule,
      AdminAuthenticationApiModule,
      HealthModule,
    ];
    const controllers = modules.flatMap(
      (module) => Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) as ControllerType[],
    );
    const observed = [...controllers, HttpMetricsController].flatMap(registeredRoutes);
    expect(observed.sort()).toEqual(routes.map(([type, name]) => type.name + '.' + name).sort());
    expect(new Set(observed).size).toBe(22);
  });

  it.each(
    routes.map(([controller, name, access]) => ({
      controller,
      name,
      access,
      label: controller.name + '.' + name,
    })),
  )('pins access metadata for $label ($access)', ({ controller, name, access }) => {
    const action = handler(controller, name);
    expect(Reflect.hasMetadata(METHOD_METADATA, action)).toBe(true);
    const isPublic =
      Reflect.getMetadata(authPublic, action) ?? Reflect.getMetadata(authPublic, controller);
    expect(Reflect.getMetadata(anyone, controller)).toBeUndefined();
    expect(Reflect.getMetadata(can, controller)).toBeUndefined();
    if (access === 'admin-session') {
      expect(Reflect.getMetadata(can, action)).toEqual([
        { policy: AdminSessionAuthorizationPolicy, ability: 'requireOwnSession' },
      ]);
    } else {
      expect(Reflect.getMetadata(can, action)).toBeUndefined();
    }
    expect(Reflect.getMetadata(anyone, action)).toBe(
      access === 'optional-catalog' ? true : undefined,
    );
    if (access === 'optional-catalog') {
      expect(isPublic).toBe(false);
      expect(Reflect.getMetadata('authentication:route', action)).toMatchObject({ optional: true });
    } else if (access === 'admin-session') {
      expect(isPublic).toBe(false);
      expect(Reflect.getMetadata(ADMIN_COOKIE_ROUTE, action)).toBe(true);
      expect(Reflect.getMetadata('authentication:route', action)).toMatchObject({
        providers: [AdminSessionCookieProvider],
      });
      expect(Reflect.getMetadata(GUARDS_METADATA, action)).toEqual([
        AdminOriginGuard,
        AdminSessionPurposeGuard,
        AuthorizationGuard,
      ]);
    } else {
      expect(isPublic).toBe(true);
      if (access === 'admin-credential-flow')
        expect(Reflect.getMetadata(GUARDS_METADATA, action)).toContain(AdminOriginGuard);
    }
    if (access === 'metrics-token' || access === 'health') {
      expect(Reflect.getMetadata('THROTTLER:SKIPdefault', controller)).toBe(true);
    }
  });

  it('reconciles every classified handler with the checked-in contract, including URI aliases', () => {
    const contract = JSON.parse(
      readFileSync(new URL('../openapi/openapi.json', import.meta.url), 'utf8'),
    ) as { paths: Record<string, Record<string, { operationId?: string }>> };
    const actual = Object.entries(contract.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => ({
        path,
        method,
        id: operation.operationId,
      })),
    );
    const expected = routes.flatMap(([controller, name, access, operationId]) => {
      const action = handler(controller, name);
      const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string;
      const suffix = Reflect.getMetadata(PATH_METADATA, action) as string;
      const method =
        RequestMethod[Reflect.getMetadata(METHOD_METADATA, action) as RequestMethod]!.toLowerCase();
      const path =
        '/' +
        [prefix, suffix]
          .filter((value) => value !== '/')
          .join('/')
          .replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
      if (access === 'metrics-token') {
        expect(actual.some((entry) => entry.path === path)).toBe(false);
        return [];
      }
      const versions = Reflect.getMetadata(VERSION_METADATA, action) as unknown;
      if (access === 'health') {
        expect(versions).toBeUndefined();
        return [{ path, method, id: operationId }];
      }
      if (controller === AdminMfaController && name === 'confirmTotp') {
        expect(versions).toBe('1');
        expect(actual.some((entry) => entry.path === path)).toBe(false);
        return [{ path: '/v1' + path, method, id: operationId }];
      }
      expect(versions).toEqual([VERSION_NEUTRAL, '1']);
      return [
        { path, method, id: operationId },
        { path: '/v1' + path, method, id: operationId + '_v1' },
      ];
    });
    expect(expected).toHaveLength(39);
    expect(new Set(expected.map((entry) => entry.method + ' ' + entry.path)).size).toBe(39);
    for (const entry of expected) {
      const operation = actual.find(
        (value) => value.path === entry.path && value.method === entry.method,
      );
      expect(operation, entry.method + ' ' + entry.path).toEqual(entry);
    }
  });
});
