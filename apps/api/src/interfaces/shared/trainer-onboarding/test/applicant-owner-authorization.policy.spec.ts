import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainerApplicationsController } from '../controllers/trainer-applications.controller.js';
import {
  ApplicantOwnerAuthorizationPolicy,
  authorizeApplicantOwner,
} from '../policies/applicant-owner-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

function fixture(authorization: AuthorizationService) {
  const methods = ['findMine', 'submit', 'updateMine'] as const;
  const service = Object.fromEntries(methods.map((method) => [method, vi.fn()]));
  const controller = new TrainerApplicationsController(service as never, authorization);
  const mocks = Object.values(service);
  const calls = (owner: string) => [
    () => controller.findMine(owner),
    () => controller.submit(owner, { applicantNote: 'Example application' }),
    () => controller.updateMine(owner, { applicantNote: 'Example update' }),
  ];
  return { calls, mocks };
}

describe('ApplicantOwnerAuthorizationPolicy', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [ApplicantOwnerAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('admits authenticated owner identity without granting capability', async () => {
    expect(
      await authorization.can(ApplicantOwnerAuthorizationPolicy, 'accessOwnResource', { id }),
    ).toBe(true);
    await expect(authorizeApplicantOwner(authorization, id)).resolves.toBe(id);
    const { calls, mocks } = fixture(authorization);
    for (const [index, call] of calls(id).entries()) {
      await call();
      expect(mocks[index]!.mock.calls).toHaveLength(1);
      expect(mocks[index]!.mock.calls[0]![0]).toBe(id);
    }
  });

  it('rejects malformed identities before delegating to any service', async () => {
    const { calls, mocks } = fixture(authorization);
    for (const owner of ['', 'invalid']) {
      for (const call of calls(owner))
        await expect(call()).rejects.toThrow('Account session is no longer valid');
    }
    for (const owner of [null, { id: 'invalid' }]) {
      expect(
        await authorization.can(ApplicantOwnerAuthorizationPolicy, 'accessOwnResource', owner),
      ).toBe(false);
      await expect(
        authorization.authorize(
          ApplicantOwnerAuthorizationPolicy,
          'requireAccessOwnResource',
          owner,
        ),
      ).rejects.toThrow('Account session is no longer valid');
    }
    for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
  });

  it('awaits authorization before each handler and does not delegate on denial', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { calls, mocks } = fixture({ authorize } as never);
    for (const call of calls(id)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(3);
    for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
    for (const args of authorize.mock.calls) {
      expect(args).toEqual([ApplicantOwnerAuthorizationPolicy, 'requireAccessOwnResource', { id }]);
      expect(Object.isFrozen(args[2])).toBe(true);
    }
  });
});
