import 'reflect-metadata';

import { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { AdminDashboardMetricsGuard } from '../../accounts/controllers/admin-dashboard-metrics.guard.js';
import { AdminDashboardAuthorizationPolicy } from '../policies/admin-dashboard-authorization.policy.js';

const operator = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const other = 'c09d7567-626e-45d8-99f1-829ce4204fbd';
const admin = (id: string): HttpAuthorizationPrincipal => ({
  realm: 'admin',
  id,
  role: 'ADMIN',
  assurance: 'legacy-password',
});

describe('feature-owned dashboard read policy (not activated)', () => {
  let module: TestingModule;
  let service: AuthorizationService;
  const config = new ConfigService();
  const legacy = new AdminDashboardMetricsGuard(config);

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [AdminDashboardAuthorizationPolicy, { provide: ConfigService, useValue: config }],
    }).compile();
    await module.init();
    service = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each([operator, '', operator + ',invalid', operator + ',' + operator])(
    'matches the existing route permission for each operator configuration %s',
    async (allowlist) => {
      config.set('SUPERADMIN_USER_IDS', allowlist);
      for (const principal of [admin(operator), admin(other)]) {
        const ctx = {
          switchToHttp: () => ({ getRequest: () => ({ user: principal }) }),
        } as unknown as ExecutionContext;
        let expected: boolean;
        try {
          expected = legacy.canActivate(ctx);
        } catch (error) {
          if (!(error instanceof ForbiddenException)) throw error;
          expected = false;
        }
        expect(await service.can(AdminDashboardAuthorizationPolicy, 'readMetrics', principal)).toBe(
          expected,
        );
      }
    },
  );

  it('denies ordinary identities and guests even when the ID is allowlisted', async () => {
    config.set('SUPERADMIN_USER_IDS', operator);
    for (const principal of [
      null,
      { realm: 'ordinary', id: operator, role: 'ATHLETE' } as const,
      { realm: 'ordinary', id: operator, role: 'TRAINER' } as const,
    ]) {
      expect(await service.can(AdminDashboardAuthorizationPolicy, 'readMetrics', principal)).toBe(
        false,
      );
    }
  });

  it('observes changed allowlist without caching a privilege on the principal', async () => {
    const principal = { ...admin(operator), assurance: 'totp' } as const;
    config.set('SUPERADMIN_USER_IDS', operator);
    expect(await service.can(AdminDashboardAuthorizationPolicy, 'readMetrics', principal)).toBe(
      true,
    );
    config.set('SUPERADMIN_USER_IDS', '');
    expect(await service.can(AdminDashboardAuthorizationPolicy, 'readMetrics', principal)).toBe(
      false,
    );
  });

  it('preserves the legacy route-specific denial message through the policy ability', async () => {
    config.set('SUPERADMIN_USER_IDS', operator);
    expect(
      await service.can(AdminDashboardAuthorizationPolicy, 'requireReadMetrics', admin(operator)),
    ).toBe(true);
    await expect(
      service.can(AdminDashboardAuthorizationPolicy, 'requireReadMetrics', admin(other)),
    ).rejects.toThrow('Insufficient administrative permissions');
  });
});
