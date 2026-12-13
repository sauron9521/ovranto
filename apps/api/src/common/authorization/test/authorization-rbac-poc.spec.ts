import 'reflect-metadata';

import { AuthorizationModule, AuthorizationService, Policy } from '@nestjs/authorization';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Role } from '#prisma/client';
import { Roles, ROLES_KEY } from '../../decorators/roles.decorator.js';
import { RolesGuard } from '../../guards/roles.guard.js';
import {
  hasAdminPermission,
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '../../rbac/admin-permissions.js';
import { parseOperatorSuperAdminIds } from '../../rbac/operator-superadmin-allowlist.js';
import { RequireAdminPermissions } from '../../rbac/permissions.decorator.js';
import { PermissionsGuard } from '../../rbac/permissions.guard.js';

type Actor = { id: string; role: Role };
const operatorId = '9fbce925-d231-4e11-bd70-0b2ca9e21f21';
const actors: Actor[] = [
  { id: operatorId, role: 'ADMIN' },
  { id: 'ordinary-admin', role: 'ADMIN' },
  { id: operatorId, role: 'ATHLETE' },
  { id: 'trainer', role: 'TRAINER' },
];

@Policy()
class LegacyParityPolicy {
  role(actor: Actor | null, roles: Role[] | undefined) {
    return !roles?.length || (!!actor && roles.includes(actor.role));
  }

  permissions(actor: Actor | null, required: unknown, configuration: unknown) {
    const permissions = parseAdminPermissionRequirement(required);
    return (
      !!actor &&
      !!permissions &&
      permissions.every((permission) =>
        hasAdminPermission(
          actor.role,
          permission,
          actor.id,
          parseOperatorSuperAdminIds(configuration),
        ),
      )
    );
  }
}

@Roles('TRAINER')
class LegacyRoles {
  @Roles('ATHLETE')
  override() {}

  @Roles()
  empty() {}

  inherited() {}
}

@RequireAdminPermissions('admin.console.read')
class LegacyPermissions {
  @RequireAdminPermissions('admin.accounts.read')
  cumulative() {}

  @RequireAdminPermissions()
  empty() {}

  inherited() {}
}

function context(controller: new () => object, method: string, user: Actor): ExecutionContext {
  return {
    getClass: () => controller,
    getHandler: () => Reflect.get(controller.prototype, method),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function allowed(check: () => boolean): boolean {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof ForbiddenException)) throw error;
    return false;
  }
}

describe('AUTHZ02 legacy RBAC parity', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  const reflector = new Reflector();

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [AuthorizationModule.forRoot({ globalGuard: false })],
      providers: [LegacyParityPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });

  afterAll(async () => {
    await module?.close();
  });

  it.each(actors)('preserves method role overrides for %j', async (actor) => {
    const guard = new RolesGuard(reflector);
    for (const method of ['override', 'empty', 'inherited']) {
      const ctx = context(LegacyRoles, method, actor);
      const roles = reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ]);
      const candidate = await authorization.can(LegacyParityPolicy, 'role', actor, roles);
      expect(candidate).toBe(allowed(() => guard.canActivate(ctx)));
    }
  });

  it.each([operatorId, '', operatorId + ',invalid'])(
    'preserves cumulative requirements and invalid configuration denial (%s)',
    async (configuration) => {
      const guard = new PermissionsGuard(
        reflector,
        new ConfigService({ SUPERADMIN_USER_IDS: configuration }),
      );
      const requirements: Record<string, AdminPermission[]> = {
        cumulative: ['admin.console.read', 'admin.accounts.read'],
        empty: [],
        inherited: ['admin.console.read'],
      };
      for (const actor of actors) {
        for (const method of Object.keys(requirements)) {
          const ctx = context(LegacyPermissions, method, actor);
          expect(
            await authorization.can(
              LegacyParityPolicy,
              'permissions',
              actor,
              requirements[method],
              configuration,
            ),
          ).toBe(allowed(() => guard.canActivate(ctx)));
        }
      }
    },
  );

  it('does not mechanically convert overriding Roles into cumulative Can checks', async () => {
    const athlete: Actor = { id: 'athlete', role: 'ATHLETE' };
    expect(await authorization.can(LegacyParityPolicy, 'role', athlete, ['ATHLETE'])).toBe(true);
    expect(await authorization.can(LegacyParityPolicy, 'role', athlete, ['TRAINER'])).toBe(false);
    // A class @Can(TRAINER) AND method @Can(ATHLETE) would deny this legacy allowed route.
    expect(new RolesGuard(reflector).canActivate(context(LegacyRoles, 'override', athlete))).toBe(
      true,
    );
  });

  it('never grants empty, unknown or malformed admin requirements', async () => {
    for (const required of [[], ['admin.future'], null, 'admin.console.read']) {
      expect(
        await authorization.can(
          LegacyParityPolicy,
          'permissions',
          actors[0]!,
          required,
          operatorId,
        ),
      ).toBe(false);
    }
  });
});
