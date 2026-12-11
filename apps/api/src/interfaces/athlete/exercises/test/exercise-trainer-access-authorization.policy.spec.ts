import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ExerciseTrainerAccessService } from '#core/exercises/public-api';
import { ExerciseTrainerAccessAuthorizationPolicy } from '../policies/exercise-trainer-access-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Exercise trainer-access realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [ExerciseTrainerAccessAuthorizationPolicy],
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
          ExerciseTrainerAccessAuthorizationPolicy,
          'requireManagePersonalExerciseAccess',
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
          ExerciseTrainerAccessAuthorizationPolicy,
          'managePersonalExerciseAccess',
          principal,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          ExerciseTrainerAccessAuthorizationPolicy,
          'requireManagePersonalExerciseAccess',
          principal,
        ),
      ).rejects.toThrow('Only athletes can share their personal exercises');
    }
  });

  it.each([
    { athlete: false, trainer: false, admin: false },
    { athlete: true, trainer: false, admin: true },
  ])('preserves fresh capability denial before any resource query: %j', async (current) => {
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    const capabilities = { getAccountCapabilities: vi.fn().mockResolvedValue(current) };
    const repository = { list: vi.fn(), grant: vi.fn(), revoke: vi.fn() };
    const service = new ExerciseTrainerAccessService(repository as never, capabilities as never);
    await authorization.authorize(
      ExerciseTrainerAccessAuthorizationPolicy,
      'requireManagePersonalExerciseAccess',
      principal,
    );
    const message = 'Only athletes can share their personal exercises';
    await expect(service.list(id, principal)).rejects.toThrow(message);
    await expect(service.grant(id, principal, id)).rejects.toThrow(message);
    await expect(service.revoke(id, principal, id)).rejects.toThrow(message);
    expect(capabilities.getAccountCapabilities).toHaveBeenCalledTimes(3);
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });
});
