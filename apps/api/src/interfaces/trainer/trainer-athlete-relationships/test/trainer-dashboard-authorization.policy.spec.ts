import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainerDashboardService } from '#core/trainer-athlete-relationships/public-api';
import { TrainerDashboardAuthorizationPolicy } from '../policies/trainer-dashboard-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
describe('Trainer dashboard realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [TrainerDashboardAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s without granting trainer capability',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      await expect(
        authorization.authorize(
          TrainerDashboardAuthorizationPolicy,
          'requireReadDashboard',
          principal,
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('denies invalid realms with the existing approval message', async () => {
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(TrainerDashboardAuthorizationPolicy, 'readDashboard', principal),
      ).toBe(false);
      await expect(
        authorization.authorize(
          TrainerDashboardAuthorizationPolicy,
          'requireReadDashboard',
          principal,
        ),
      ).rejects.toThrow('Current trainer approval is required');
    }
  });

  it.each([
    { athlete: true, trainer: false, admin: false },
    { athlete: false, trainer: false, admin: true },
  ])('preserves current persisted capability denial before aggregate reads: %j', async (grants) => {
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    const capabilities = { getAccountCapabilities: vi.fn().mockResolvedValue(grants) };
    const repository = { countOverview: vi.fn(), countClientProgress: vi.fn() };
    const service = new TrainerDashboardService(capabilities, repository as never);
    await authorization.authorize(
      TrainerDashboardAuthorizationPolicy,
      'requireReadDashboard',
      principal,
    );
    await expect(service.overview(principal)).rejects.toThrow(
      'Current trainer approval is required',
    );
    await expect(service.clientProgress(principal, id)).rejects.toThrow(
      'Current trainer approval is required',
    );
    expect(capabilities.getAccountCapabilities).toHaveBeenCalledTimes(2);
    expect(repository.countOverview).not.toHaveBeenCalled();
    expect(repository.countClientProgress).not.toHaveBeenCalled();
  });
});
