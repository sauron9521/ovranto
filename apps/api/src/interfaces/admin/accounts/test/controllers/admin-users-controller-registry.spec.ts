import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

import { AccountsModule } from '#core/accounts/accounts.module';
import { AdminAccountsApiModule } from '../../admin-accounts-api.module.js';
import { AdminDashboardMetricsController } from '../../controllers/admin-dashboard-metrics.controller.js';
import { AdminUsersController } from '../../controllers/admin-users.controller.js';
import { AdminAccountsAuthorizationPolicy } from '../../policies/admin-accounts-authorization.policy.js';

describe('AdminAccountsApiModule controller registry', () => {
  it('owns the directory controller exactly once and imports its feature provider', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AdminAccountsApiModule)).toEqual([
      AdminUsersController,
      AdminDashboardMetricsController,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AccountsModule)).not.toContain(
      AdminUsersController,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AdminAccountsApiModule)).toContain(
      AccountsModule,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AdminAccountsApiModule)).toContain(
      AdminAccountsAuthorizationPolicy,
    );
    expect(Reflect.getMetadata(PATH_METADATA, AdminUsersController)).toBe('admin/users');
  });

  it.each([
    ['list', '/'],
    ['detail', ':userId'],
  ] as const)('preserves GET %s route metadata', (method, path) => {
    const handler = Object.getOwnPropertyDescriptor(AdminUsersController.prototype, method)?.value;
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
  });
});
