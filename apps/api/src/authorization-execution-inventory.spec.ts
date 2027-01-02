import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { AuthorizationGuard } from '@nestjs/authorization';
import { RequestMethod, VERSION_NEUTRAL, type Type } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import { classifyAuthorizationDeclaration } from '#common/authorization/authorization-declaration.guard';
import { AUTHORIZATION_EXECUTION } from '#common/authorization/authorization-execution.decorator';
import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { HttpMetricsController } from '#common/http-metrics/http-metrics.controller';
import { HealthModule } from '#infra/health/health.module';
import { AdminApiModule } from '#interfaces/admin/admin-api.module';
import { AthleteApiModule } from '#interfaces/athlete/athlete-api.module';
import { PublicApiModule } from '#interfaces/public/public-api.module';
import { SharedApiModule } from '#interfaces/shared/shared-api.module';
import { TrainerApiModule } from '#interfaces/trainer/trainer-api.module';

const authPublic = Symbol.for('@nestjs/authentication:public');
const can = 'authorization:can';
const anyone = 'authorization:can-anyone';

function leafControllers(root: Type): Type[] {
  const children = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, root) ?? []) as Type[];
  return children.flatMap(
    (module) => (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) ?? []) as Type[],
  );
}

const controllers = [
  ...[AdminApiModule, AthleteApiModule, PublicApiModule, SharedApiModule, TrainerApiModule].flatMap(
    leafControllers,
  ),
  ...((Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, HealthModule) ?? []) as Type[]),
  HttpMetricsController,
];

function inventory() {
  return controllers.flatMap((controller) =>
    Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
      const action = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as
        object | undefined;
      if (!action || !Reflect.hasMetadata(METHOD_METADATA, action)) return [];
      return [{ controller, name, action }];
    }),
  );
}

describe('AUTHZ09 explicit HTTP authorization execution inventory', () => {
  it('classifies every registered handler exactly once, retaining local policy execution', () => {
    const counts: Record<string, number> = {};
    for (const { controller, name, action } of inventory()) {
      const label = controller.name + '.' + name;
      const deferred = Reflect.getOwnMetadata(AUTHORIZATION_EXECUTION, action) as
        string | undefined;
      const policy = Reflect.getOwnMetadata(can, action) as unknown;
      const publicRoute =
        Reflect.getMetadata(authPublic, action) ?? Reflect.getMetadata(authPublic, controller);
      const optional = Reflect.getOwnMetadata(anyone, action) === true;
      const guards = [
        ...((Reflect.getMetadata(GUARDS_METADATA, controller) ?? []) as unknown[]),
        ...((Reflect.getMetadata(GUARDS_METADATA, action) ?? []) as unknown[]),
      ];
      expect(Reflect.getOwnMetadata(AUTHORIZATION_EXECUTION, controller), label).toBeUndefined();
      expect(Reflect.getOwnMetadata(anyone, controller), label).toBeUndefined();
      expect(Reflect.getOwnMetadata(can, controller), label).toBeUndefined();
      expect(
        [Boolean(deferred), Boolean(policy), publicRoute === true, optional].filter(Boolean),
        label,
      ).toHaveLength(1);
      const category = deferred ?? (policy ? 'local-guard' : optional ? 'optional' : 'public');
      expect(classifyAuthorizationDeclaration(controller, action), label).toBe(category);
      counts[category] = (counts[category] ?? 0) + 1;
      expect(guards.includes(AuthorizationGuard), label).toBe(Boolean(policy));
      if (deferred) {
        expect(['ordinary-strict', 'ordinary-owner', 'ordinary-actor', 'admin'], label).toContain(
          deferred,
        );
        expect(
          Boolean(
            Reflect.getMetadata(ADMIN_COOKIE_ROUTE, action) ??
            Reflect.getMetadata(ADMIN_COOKIE_ROUTE, controller),
          ),
          label,
        ).toBe(deferred === 'admin');
        expect(publicRoute, label).not.toBe(true);
      }
    }
    expect(counts).toEqual({
      'local-guard': 6,
      admin: 8,
      'ordinary-strict': 73,
      'ordinary-owner': 33,
      'ordinary-actor': 4,
      optional: 4,
      public: 16,
    });
    expect(new Set(controllers).size).toBe(controllers.length);
  });

  it('matches the complete OpenAPI method/path inventory and excluded metrics route', () => {
    const contract = JSON.parse(
      readFileSync(new URL('../openapi/openapi.json', import.meta.url), 'utf8'),
    ) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const expected = Object.entries(contract.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => method.toUpperCase() + ' ' + path),
    );
    const actual: string[] = [];
    for (const { controller, action } of inventory()) {
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, action) as RequestMethod]!;
      const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string;
      const suffix = Reflect.getMetadata(PATH_METADATA, action) as string;
      const path =
        '/' +
        [prefix, suffix]
          .filter((value) => value !== '/')
          .join('/')
          .replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
      if (controller === HttpMetricsController) {
        expect(method + ' ' + path).toBe('GET /internal/metrics');
        continue;
      }
      const versions = (Reflect.getMetadata(VERSION_METADATA, action) ??
        Reflect.getMetadata(VERSION_METADATA, controller)) as unknown;
      if (path === '/auth/admin-mfa/totp' && method === 'POST') {
        expect(versions).toBe('1');
        actual.push(method + ' /v1' + path);
        continue;
      }
      actual.push(method + ' ' + path);
      if (versions !== undefined) {
        expect(versions).toEqual([VERSION_NEUTRAL, '1']);
        actual.push(method + ' /v1' + path);
      }
    }
    expect(actual).toHaveLength(283);
    expect(new Set(actual).size).toBe(actual.length);
    expect(actual.sort()).toEqual(expected.sort());
  });
});
