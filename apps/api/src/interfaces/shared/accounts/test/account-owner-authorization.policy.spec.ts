import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { UsersController } from '../controllers/users.controller.js';
import {
  AccountOwnerAuthorizationPolicy,
  authorizeAccountOwner,
} from '../policies/account-owner-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

function fixture(authorization: AuthorizationService) {
  const methods = [
    'getAccountCapabilities',
    'getMyAccount',
    'updateMe',
    'updateMyPreferences',
    'getMyWorkoutPreferences',
    'updateMyWorkoutPreferences',
    'initializeMyWorkoutPreferences',
    'upload',
    'delete',
  ] as const;
  const accounts = Object.fromEntries(methods.slice(0, 7).map((method) => [method, vi.fn()]));
  const avatars = { upload: vi.fn(), delete: vi.fn() };
  const controller = new UsersController(accounts as never, avatars as never, authorization);
  const mocks = [...Object.values(accounts), ...Object.values(avatars)];
  const calls = (owner: string) => [
    () => controller.myCapabilities(owner, { setHeader: vi.fn() } as never),
    () => controller.me(owner),
    () => controller.updateMe(owner, { displayName: 'Example' }),
    () => controller.updatePreferences(owner, { preferredLocale: 'uk' }),
    () => controller.myWorkoutPreferences(owner),
    () => controller.updateWorkoutPreferences(owner, { autoRestTimer: false }),
    () => controller.initializeWorkoutPreferences(owner, { restDurationSeconds: 120 }),
    () => controller.uploadAvatar(owner, undefined),
    () => controller.deleteAvatar(owner),
  ];
  return { calls, mocks };
}

describe('AccountOwnerAuthorizationPolicy', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [AccountOwnerAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('admits authenticated owner identity without granting capability', async () => {
    expect(
      await authorization.can(AccountOwnerAuthorizationPolicy, 'accessOwnResource', { id }),
    ).toBe(true);
    await expect(authorizeAccountOwner(authorization, id)).resolves.toBe(id);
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
        await expect(call()).rejects.toThrow('Insufficient permissions');
    }
    for (const owner of [null, { id: 'invalid' }]) {
      expect(
        await authorization.can(AccountOwnerAuthorizationPolicy, 'accessOwnResource', owner),
      ).toBe(false);
      await expect(
        authorization.authorize(AccountOwnerAuthorizationPolicy, 'requireAccessOwnResource', owner),
      ).rejects.toThrow('Insufficient permissions');
    }
    for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
  });

  it('awaits authorization before each handler and does not delegate on denial', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { calls, mocks } = fixture({ authorize } as never);
    for (const call of calls(id)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(9);
    for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
    for (const args of authorize.mock.calls) {
      expect(args).toEqual([AccountOwnerAuthorizationPolicy, 'requireAccessOwnResource', { id }]);
      expect(Object.isFrozen(args[2])).toBe(true);
    }
  });
});
