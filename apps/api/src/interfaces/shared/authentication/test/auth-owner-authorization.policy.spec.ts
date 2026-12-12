import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { SessionsController } from '../controllers/sessions.controller.js';
import { EmailVerificationResendController } from '../controllers/email-verification-resend.controller.js';
import { AuthOwnerAuthorizationPolicy } from '../policies/auth-owner-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const user = { id, email: 'member@example.test', emailVerified: false };

function fixture(authorization: AuthorizationService) {
  const sessions = { list: vi.fn().mockResolvedValue([]), revoke: vi.fn().mockResolvedValue(true) };
  const signIn = { signOutEverywhere: vi.fn() };
  const verification = { send: vi.fn() };
  const controller = new SessionsController(sessions as never, signIn as never, authorization);
  const resend = new EmailVerificationResendController(verification as never, authorization);
  const calls = (owner: string) => [
    () => controller.list(owner, undefined),
    () => controller.revoke(owner, 'fixture-session'),
    () => controller.signOutEverywhere(owner),
    () => resend.resend({ ...user, id: owner }),
  ];
  return { calls, sessions, signIn, verification, resend };
}

describe('AuthOwnerAuthorizationPolicy', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [AuthOwnerAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('preserves owner-scoped session and resend delegation', async () => {
    const { calls, sessions, signIn, verification } = fixture(authorization);
    expect(await authorization.can(AuthOwnerAuthorizationPolicy, 'accessOwnResource', { id })).toBe(
      true,
    );
    for (const call of calls(id)) await call();
    expect(sessions.list).toHaveBeenCalledExactlyOnceWith(id);
    expect(sessions.revoke).toHaveBeenCalledExactlyOnceWith('fixture-session', { userId: id });
    expect(signIn.signOutEverywhere).toHaveBeenCalledExactlyOnceWith(id);
    expect(verification.send).toHaveBeenCalledExactlyOnceWith(user);
  });

  it('rejects malformed identity without session or email operations', async () => {
    const { calls, sessions, signIn, verification } = fixture(authorization);
    for (const owner of [null, { id: 'invalid' }]) {
      expect(
        await authorization.can(AuthOwnerAuthorizationPolicy, 'accessOwnResource', owner),
      ).toBe(false);
      await expect(
        authorization.authorize(AuthOwnerAuthorizationPolicy, 'requireAccessOwnResource', owner),
      ).rejects.toThrow('Insufficient permissions');
    }
    for (const call of calls('invalid'))
      await expect(call()).rejects.toThrow('Insufficient permissions');
    for (const mock of [
      ...Object.values(sessions),
      ...Object.values(signIn),
      ...Object.values(verification),
    ])
      expect(mock).not.toHaveBeenCalled();
  });

  it('preserves verified-email conflict and does not call services when policy rejects', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { calls, sessions, signIn, verification, resend } = fixture({ authorize } as never);
    await expect(resend.resend({ ...user, emailVerified: true })).rejects.toThrow(
      'Email address already verified',
    );
    expect(authorize).not.toHaveBeenCalled();
    for (const call of calls(id)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(4);
    for (const args of authorize.mock.calls) {
      expect(args).toEqual([AuthOwnerAuthorizationPolicy, 'requireAccessOwnResource', { id }]);
      expect(Object.isFrozen(args[2])).toBe(true);
    }
    for (const mock of [
      ...Object.values(sessions),
      ...Object.values(signIn),
      ...Object.values(verification),
    ])
      expect(mock).not.toHaveBeenCalled();
  });
});
