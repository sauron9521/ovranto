import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutAnalyticsService } from '#core/workout-analytics/public-api';
import { WorkoutAnalyticsAuthorizationPolicy } from '../policies/workout-analytics-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Workout analytics realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [WorkoutAnalyticsAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s without granting resource access',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      await expect(
        authorization.authorize(
          WorkoutAnalyticsAuthorizationPolicy,
          'requireReadPersonalAnalytics',
          principal,
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('denies guest and Admin with the existing message', async () => {
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(
          WorkoutAnalyticsAuthorizationPolicy,
          'readPersonalAnalytics',
          principal,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          WorkoutAnalyticsAuthorizationPolicy,
          'requireReadPersonalAnalytics',
          principal,
        ),
      ).rejects.toThrow('Only athletes can manage personal workouts');
    }
  });

  it('keeps current persisted capability denial authoritative for all four reads', async () => {
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    const capabilities = {
      getAccountCapabilities: vi
        .fn()
        .mockResolvedValue({ athlete: false, admin: true, trainer: false }),
    };
    const repository = {
      readSummary: vi.fn(),
      readPersonalRecords: vi.fn(),
      readExercise: vi.fn(),
      readPreviousSets: vi.fn(),
    };
    const service = new WorkoutAnalyticsService(repository as never, capabilities);
    await authorization.authorize(
      WorkoutAnalyticsAuthorizationPolicy,
      'requireReadPersonalAnalytics',
      principal,
    );
    const message = 'Only athletes can manage personal workouts';
    await expect(service.summary(principal, { range: '30d' })).rejects.toThrow(message);
    await expect(service.personalRecords(principal)).rejects.toThrow(message);
    await expect(service.exercise(principal, id, { range: '30d' })).rejects.toThrow(message);
    await expect(service.previousSets(principal, id)).rejects.toThrow(message);
    expect(capabilities.getAccountCapabilities).toHaveBeenCalledTimes(4);
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });
});
