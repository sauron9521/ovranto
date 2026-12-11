import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutsService } from '#core/workouts/public-api';
import { WorkoutReadAuthorizationPolicy } from '../policies/workout-read-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Workout read realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [WorkoutReadAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s to the service capability check',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      await expect(
        authorization.authorize(
          WorkoutReadAuthorizationPolicy,
          'requireReadPersonalWorkouts',
          principal,
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('denies guest and Admin realm with the existing message', async () => {
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(WorkoutReadAuthorizationPolicy, 'readPersonalWorkouts', principal),
      ).toBe(false);
      await expect(
        authorization.authorize(
          WorkoutReadAuthorizationPolicy,
          'requireReadPersonalWorkouts',
          principal,
        ),
      ).rejects.toThrow('Only athletes can manage personal workouts');
    }
  });

  it('does not replace the actual fresh persisted capability check on any read', async () => {
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    const capabilities = {
      getAccountCapabilities: vi
        .fn()
        .mockResolvedValue({ athlete: false, admin: true, trainer: false }),
    };
    const repository = { findMany: vi.fn(), findById: vi.fn(), findCompletedExport: vi.fn() };
    const service = new WorkoutsService(
      repository as never,
      {} as never,
      {} as never,
      capabilities as never,
    );
    await authorization.authorize(
      WorkoutReadAuthorizationPolicy,
      'requireReadPersonalWorkouts',
      principal,
    );
    await expect(service.findMany(principal, { page: 1, limit: 20 })).rejects.toThrow(
      'Only athletes can manage personal workouts',
    );
    await expect(service.findOne(id, principal)).rejects.toThrow(
      'Only athletes can manage personal workouts',
    );
    await expect(service.exportCompleted(id, principal, { locale: 'en' })).rejects.toThrow(
      'Only athletes can manage personal workouts',
    );
    expect(capabilities.getAccountCapabilities).toHaveBeenCalledTimes(3);
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });
});
