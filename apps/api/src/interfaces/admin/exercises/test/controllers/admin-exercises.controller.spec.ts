import type { SessionRecord } from '@nestjs/authentication';
import { ForbiddenException } from '@nestjs/common';
import { recordAdminCookieEvidence } from '#common/auth/admin-cookie-evidence';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { AdminExercisesController } from '../../controllers/admin-exercises.controller.js';
import { AdminExerciseAuthorizationPolicy } from '../../policies/admin-exercise-authorization.policy.js';

describe('AdminExercisesController exact session boundary', () => {
  const principal: HttpAuthorizationPrincipal = {
    realm: 'admin',
    id: 'operator',
    role: 'ADMIN',
    assurance: 'totp',
  };
  const body = {
    name: 'Global',
    exerciseType: 'STRENGTH' as const,
    muscleGroups: [{ slug: 'chest', role: 'PRIMARY' as const }],
    equipment: [],
  };
  const setup = () => {
    const exercises = { create: vi.fn(), update: vi.fn(), archive: vi.fn() };
    const authority = { assertForWrite: vi.fn().mockResolvedValue(undefined) };
    const authorization = { authorize: vi.fn().mockResolvedValue(undefined) };
    const controller = new AdminExercisesController(
      exercises as never,
      authority as never,
      authorization as never,
    );
    const user = { id: 'operator', role: 'ADMIN' };
    const now = new Date();
    const session: SessionRecord = {
      id: 'exact-session',
      userId: user.id,
      mfa: 'verified',
      createdAt: now,
      lastActiveAt: now,
      expiresAt: now,
      metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1', adminMfaMethod: 'totp' },
    };
    const request = { user, session, headers: { origin: 'https://admin.example.test' } };
    return { exercises, authority, authorization, controller, request, user, session };
  };

  it('rejects spoofed or password-only evidence before the domain is called', async () => {
    const { exercises, controller, request, user, session } = setup();
    await expect(controller.create(principal, request, body)).rejects.toThrow(ForbiddenException);
    recordAdminCookieEvidence(request, user, session, 'legacy-password');
    await expect(
      controller.update(principal, request, 'exercise', { name: 'Denied' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(controller.archive(principal, request, 'exercise')).rejects.toThrow(
      ForbiddenException,
    );
    expect(exercises.create).not.toHaveBeenCalled();
    expect(exercises.update).not.toHaveBeenCalled();
    expect(exercises.archive).not.toHaveBeenCalled();
  });

  it('binds the callback to the original actor and exact session', async () => {
    const { exercises, authority, authorization, controller, request, user, session } = setup();
    recordAdminCookieEvidence(request, user, session, 'totp');
    await controller.create(principal, request, body);
    const [actor, payload, check] = exercises.create.mock.calls[0]!;
    expect(actor).toEqual({ id: 'operator', role: 'ADMIN' });
    expect(payload).toEqual(body);
    expect(authorization.authorize).toHaveBeenCalledWith(
      AdminExerciseAuthorizationPolicy,
      'requireTotp',
      principal,
    );
    const tx = {};
    await check(tx, 'operator');
    expect(authority.assertForWrite).toHaveBeenCalledExactlyOnceWith(
      tx,
      'operator',
      'exact-session',
    );
    expect(() => check(tx, 'another')).toThrow(ForbiddenException);
  });
});
