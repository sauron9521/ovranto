import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutsService } from '#core/workouts/public-api';
import { WorkoutEditAuthorizationPolicy } from '../policies/workout-edit-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Workout edit realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [WorkoutEditAuthorizationPolicy],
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
          WorkoutEditAuthorizationPolicy,
          'requireEditPersonalWorkout',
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
        await authorization.can(WorkoutEditAuthorizationPolicy, 'editPersonalWorkout', principal),
      ).toBe(false);
      await expect(
        authorization.authorize(
          WorkoutEditAuthorizationPolicy,
          'requireEditPersonalWorkout',
          principal,
        ),
      ).rejects.toThrow('Only athletes can manage personal workouts');
    }
  });

  it('keeps current persisted capability rejection authoritative on both writes', async () => {
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    const capabilities = {
      getAccountCapabilities: vi
        .fn()
        .mockResolvedValue({ athlete: false, admin: true, trainer: false }),
    };
    const repository = { findById: vi.fn(), update: vi.fn(), updateSet: vi.fn() };
    const service = new WorkoutsService(
      repository as never,
      {} as never,
      {} as never,
      capabilities as never,
    );
    await authorization.authorize(
      WorkoutEditAuthorizationPolicy,
      'requireEditPersonalWorkout',
      principal,
    );
    await expect(service.update(id, principal, { title: 'Denied edit' })).rejects.toThrow(
      'Only athletes can manage personal workouts',
    );
    await expect(
      service.updateSet(id, id, principal, {
        status: 'COMPLETED',
        actualReps: 8,
        expectedRevision: 0,
      }),
    ).rejects.toThrow('Only athletes can manage personal workouts');
    expect(capabilities.getAccountCapabilities).toHaveBeenCalledTimes(2);
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });
});
