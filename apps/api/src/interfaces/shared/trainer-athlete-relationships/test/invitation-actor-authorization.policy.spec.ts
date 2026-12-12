import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainerAthletesController } from '../controllers/trainer-athletes.controller.js';
import { InvitationActorAuthorizationPolicy } from '../policies/invitation-actor-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const resourceId = '11111111-1111-4111-8111-111111111111';
type Actor = { id: string; role: 'ATHLETE' | 'TRAINER' | 'ADMIN' };

function fixture(authorization: AuthorizationService) {
  const methods = ['create'] as const;
  const service = Object.fromEntries(methods.map((method) => [method, vi.fn()]));
  const controller = new TrainerAthletesController(service as never, authorization);
  const calls = (actor: Actor) => [() => controller.create(actor, { userId: resourceId })];
  return { calls, mocks: Object.values(service) };
}

describe('InvitationActorAuthorizationPolicy', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [InvitationActorAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER', 'ADMIN'] as const)(
    'retains the existing actor contract for %s without granting resource authority',
    async (role) => {
      const actor = { id, role };
      const { calls, mocks } = fixture(authorization);
      expect(
        await authorization.can(
          InvitationActorAuthorizationPolicy,
          'accessAsActor',
          actor as Actor | null,
        ),
      ).toBe(true);
      for (const [index, call] of calls(actor).entries()) {
        await call();
        expect(mocks[index]!.mock.calls).toHaveLength(1);
        expect(mocks[index]!.mock.calls[0]).toContainEqual(actor);
      }
    },
  );

  it('rejects malformed identity without service delegation', async () => {
    const { calls, mocks } = fixture(authorization);
    for (const actor of [null, { id: 'invalid', role: 'ATHLETE' }, { id, role: 'unknown' }]) {
      expect(
        await authorization.can(
          InvitationActorAuthorizationPolicy,
          'accessAsActor',
          actor as Actor | null,
        ),
      ).toBe(false);
      for (const call of calls(actor as Actor))
        await expect(call()).rejects.toThrow('Insufficient permissions');
    }
    for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
  });

  it('does not delegate when policy rejects and passes only immutable actor identity', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { calls, mocks } = fixture({ authorize } as never);
    const actor = { id, role: 'ATHLETE', email: 'fixture@example.test' } as const;
    for (const call of calls(actor)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(1);
    for (const args of authorize.mock.calls) {
      expect(args).toEqual([
        InvitationActorAuthorizationPolicy,
        'requireAccessAsActor',
        { id, role: 'ATHLETE' },
      ]);
      expect(Object.isFrozen(args[2])).toBe(true);
    }
    for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
  });
});
