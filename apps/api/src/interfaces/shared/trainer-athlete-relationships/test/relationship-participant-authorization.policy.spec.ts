import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { TrainerAthletesController } from '../controllers/trainer-athletes.controller.js';
import { RelationshipParticipantAuthorizationPolicy } from '../policies/relationship-participant-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

function fixture(authorization: AuthorizationService) {
  const methods = ['findMany', 'findOne', 'accept', 'decline', 'cancel', 'terminate'] as const;
  const service = Object.fromEntries(methods.map((method) => [method, vi.fn()])) as Record<
    (typeof methods)[number],
    ReturnType<typeof vi.fn>
  >;
  const controller = new TrainerAthletesController(service as never, authorization);
  const calls = (principal: HttpAuthorizationPrincipal | null) => [
    () => controller.findMany(principal, { page: 1, limit: 20 }),
    () => controller.findOne(id, principal),
    () => controller.accept(id, principal),
    () => controller.decline(id, principal),
    () => controller.cancel(id, principal, undefined),
    () => controller.terminate(id, principal, { reason: 'Finished' }),
  ];
  return { methods, service, calls };
}

describe('RelationshipParticipantAuthorizationPolicy', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [RelationshipParticipantAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s without granting resource privileges',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      const { methods, service, calls } = fixture(authorization);
      for (const [index, call] of calls(principal).entries()) {
        await call();
        expect(service[methods[index]!]).toHaveBeenCalledOnce();
        expect(service[methods[index]!].mock.calls[0]).toContainEqual({ id, role });
      }
    },
  );

  it('denies invalid realm before service execution', async () => {
    const { service, calls } = fixture(authorization);
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(
          RelationshipParticipantAuthorizationPolicy,
          'accessAsParticipant',
          principal,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          RelationshipParticipantAuthorizationPolicy,
          'requireAccessAsParticipant',
          principal,
        ),
      ).rejects.toThrow('Only active participants can manage relationships');
      for (const call of calls(principal))
        await expect(call()).rejects.toThrow('Only active participants can manage relationships');
    }
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
  });

  it('does not access services if the policy rejects', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { service, calls } = fixture({ authorize } as never);
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    for (const call of calls(principal)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(6);
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
    for (const args of authorize.mock.calls)
      expect(args).toEqual([
        RelationshipParticipantAuthorizationPolicy,
        'requireAccessAsParticipant',
        principal,
      ]);
  });
});
