import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutsService } from '#core/workouts/public-api';
import { WorkoutCreationAuthorizationPolicy } from '../policies/workout-creation-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Workout creation realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [WorkoutCreationAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s without granting source access',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      await expect(
        authorization.authorize(
          WorkoutCreationAuthorizationPolicy,
          'requireCreatePersonalWorkout',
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
          WorkoutCreationAuthorizationPolicy,
          'createPersonalWorkout',
          principal,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          WorkoutCreationAuthorizationPolicy,
          'requireCreatePersonalWorkout',
          principal,
        ),
      ).rejects.toThrow('Only athletes can manage personal workouts');
    }
  });

  it('preserves fresh persisted capability rejection before all four creation and replay paths', async () => {
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    const capabilities = {
      getAccountCapabilities: vi
        .fn()
        .mockResolvedValue({ athlete: false, admin: true, trainer: false }),
    };
    const repository = {
      create: vi.fn(),
      createFromProgram: vi.fn(),
      createFromTemplate: vi.fn(),
      createFromSharedTemplate: vi.fn(),
      findByIdempotencyKey: vi.fn(),
    };
    const service = new WorkoutsService(
      repository as never,
      {} as never,
      {} as never,
      capabilities as never,
    );
    await authorization.authorize(
      WorkoutCreationAuthorizationPolicy,
      'requireCreatePersonalWorkout',
      principal,
    );
    const message = 'Only athletes can manage personal workouts';
    await expect(
      service.create(principal, { title: 'Personal workout', exercises: [] }, 'same-request-key'),
    ).rejects.toThrow(message);
    await expect(
      service.createFromProgram(
        principal,
        { assignmentId: id, programWorkoutId: id },
        'same-request-key',
      ),
    ).rejects.toThrow(message);
    await expect(
      service.createFromTemplate(
        principal,
        { templateId: id, expectedRevision: 'a'.repeat(64) },
        'same-request-key',
      ),
    ).rejects.toThrow(message);
    await expect(
      service.createFromSharedTemplate(
        principal,
        { shareId: id, expectedRevision: 'b'.repeat(64) },
        'same-request-key',
      ),
    ).rejects.toThrow(message);
    expect(capabilities.getAccountCapabilities).toHaveBeenCalledTimes(4);
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });
});
