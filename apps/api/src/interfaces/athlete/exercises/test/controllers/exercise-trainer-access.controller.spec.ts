import { RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { ExerciseTrainerAccessAuthorizationPolicy } from '../../policies/exercise-trainer-access-authorization.policy.js';
import { ExerciseTrainerAccessController } from '../../controllers/exercise-trainer-access.controller.js';
import type { ExerciseTrainerAccessService, ExerciseActor } from '#core/exercises/public-api';

describe('ExerciseTrainerAccessController', () => {
  const service = {
    list: vi.fn(),
    grant: vi.fn(),
    revoke: vi.fn(),
  };

  const athlete: ExerciseActor = { id: 'athlete-1', role: 'ATHLETE' };
  const principal = { id: athlete.id, role: 'ATHLETE', realm: 'ordinary' } as const;
  const authorization = { authorize: vi.fn() };
  const exerciseId = 'exercise-1';
  const trainerId = '11111111-1111-4111-8111-111111111111';
  let controller: ExerciseTrainerAccessController;

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new ExerciseTrainerAccessController(
      service as unknown as ExerciseTrainerAccessService,
      authorization as never,
    );
  });

  it('delegates the access list to the service with the authenticated athlete', async () => {
    const result = [{ trainerId }];
    service.list.mockResolvedValue(result);

    await expect(controller.list(exerciseId, principal)).resolves.toBe(result);
    expect(service.list).toHaveBeenCalledWith(exerciseId, athlete);
  });

  it('delegates trainer grants with a validated DTO trainer ID', async () => {
    const body = { trainerId };
    const result = { id: 'grant-1', trainerId };
    service.grant.mockResolvedValue(result);

    await expect(controller.grant(exerciseId, principal, body)).resolves.toBe(result);
    expect(service.grant).toHaveBeenCalledWith(exerciseId, athlete, trainerId);
  });

  it('delegates trainer revocation with the supplied actor and IDs', async () => {
    service.revoke.mockResolvedValue(undefined);

    await expect(controller.revoke(exerciseId, trainerId, principal)).resolves.toBeUndefined();
    expect(service.revoke).toHaveBeenCalledWith(exerciseId, athlete, trainerId);
  });

  it('retains nested trainer-access routes and HTTP status overrides', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ExerciseTrainerAccessController)).toBe(
      'exercises/:id/trainer-access',
    );
    const methods = ExerciseTrainerAccessController.prototype;
    const getHandler = (name: string) => Object.getOwnPropertyDescriptor(methods, name)?.value;
    expect(Reflect.getMetadata(METHOD_METADATA, getHandler('list'))).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(METHOD_METADATA, getHandler('grant'))).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(METHOD_METADATA, getHandler('revoke'))).toBe(RequestMethod.DELETE);
    expect(Reflect.getMetadata(PATH_METADATA, getHandler('revoke'))).toBe(':trainerId');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, getHandler('grant'))).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, getHandler('revoke'))).toBe(204);
  });

  it('admits ordinary TRAINER personal access management before service execution', async () => {
    const trainer = { ...principal, role: 'TRAINER' } as const;
    const actor = { id: trainer.id, role: 'TRAINER' };
    await controller.list(exerciseId, trainer);
    await controller.grant(exerciseId, trainer, { trainerId });
    await controller.revoke(exerciseId, trainerId, trainer);
    expect(authorization.authorize).toHaveBeenCalledTimes(3);
    for (const [index, method] of (['list', 'grant', 'revoke'] as const).entries()) {
      expect(authorization.authorize).toHaveBeenNthCalledWith(
        index + 1,
        ExerciseTrainerAccessAuthorizationPolicy,
        'requireManagePersonalExerciseAccess',
        trainer,
      );
      expect(authorization.authorize.mock.invocationCallOrder[index]).toBeLessThan(
        service[method].mock.invocationCallOrder[0]!,
      );
    }
    expect(service.list).toHaveBeenCalledExactlyOnceWith(exerciseId, actor);
    expect(service.grant).toHaveBeenCalledExactlyOnceWith(exerciseId, actor, trainerId);
    expect(service.revoke).toHaveBeenCalledExactlyOnceWith(exerciseId, actor, trainerId);
  });

  it('rejects invalid realm and policy denial before all three service calls', async () => {
    const admin = { realm: 'admin', id: athlete.id, role: 'ADMIN', assurance: 'totp' } as const;
    const check = async (
      candidate: Parameters<ExerciseTrainerAccessController['list']>[1],
      message: string,
    ) => {
      await expect(controller.list(exerciseId, candidate)).rejects.toThrow(message);
      await expect(controller.grant(exerciseId, candidate, { trainerId })).rejects.toThrow(message);
      await expect(controller.revoke(exerciseId, trainerId, candidate)).rejects.toThrow(message);
    };
    await check(null, 'Only athletes can share their personal exercises');
    await check(admin, 'Only athletes can share their personal exercises');
    expect(authorization.authorize).not.toHaveBeenCalled();
    authorization.authorize.mockRejectedValue(new Error('denied'));
    await check(principal, 'denied');
    expect(authorization.authorize).toHaveBeenCalledTimes(3);
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
  });
});
