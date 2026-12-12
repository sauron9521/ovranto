import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AccountDeletionRequestsController } from '../controllers/account-deletion-requests.controller.js';
import { DeletionRequestOwnerAuthorizationPolicy } from '../policies/deletion-request-owner-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const input = { confirm: true as const, password: 'fixture-only' };

function fixture(authorization: AuthorizationService) {
  const service = { findOwn: vi.fn(), submit: vi.fn() };
  const controller = new AccountDeletionRequestsController(service as never, authorization);
  return { service, controller };
}

describe('DeletionRequestOwnerAuthorizationPolicy', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [DeletionRequestOwnerAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('admits owner identity and preserves the service confirmation boundary', async () => {
    const { service, controller } = fixture(authorization);
    expect(
      await authorization.can(DeletionRequestOwnerAuthorizationPolicy, 'accessOwnResource', { id }),
    ).toBe(true);
    await controller.findOwn(id);
    await controller.submit(id, input);
    expect(service.findOwn).toHaveBeenCalledExactlyOnceWith(id);
    expect(service.submit).toHaveBeenCalledExactlyOnceWith(id, input);
  });

  it('rejects malformed identity before service calls', async () => {
    const { service, controller } = fixture(authorization);
    for (const owner of [null, { id: 'invalid' }]) {
      expect(
        await authorization.can(
          DeletionRequestOwnerAuthorizationPolicy,
          'accessOwnResource',
          owner,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          DeletionRequestOwnerAuthorizationPolicy,
          'requireAccessOwnResource',
          owner,
        ),
      ).rejects.toThrow('Insufficient permissions');
    }
    await expect(controller.findOwn('invalid')).rejects.toThrow('Insufficient permissions');
    await expect(controller.submit('invalid', input)).rejects.toThrow('Insufficient permissions');
    expect(service.findOwn).not.toHaveBeenCalled();
    expect(service.submit).not.toHaveBeenCalled();
  });

  it('does not delegate on policy denial and never passes confirmation input to the policy', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { service, controller } = fixture({ authorize } as never);
    await expect(controller.findOwn(id)).rejects.toThrow('denied');
    await expect(controller.submit(id, input)).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(2);
    for (const args of authorize.mock.calls) {
      expect(args).toEqual([
        DeletionRequestOwnerAuthorizationPolicy,
        'requireAccessOwnResource',
        { id },
      ]);
      expect(Object.isFrozen(args[2])).toBe(true);
    }
    expect(service.findOwn).not.toHaveBeenCalled();
    expect(service.submit).not.toHaveBeenCalled();
  });
});
