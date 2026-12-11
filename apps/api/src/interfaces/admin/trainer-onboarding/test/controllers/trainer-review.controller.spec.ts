import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TrainerReviewAuthorizationPolicy } from '../../policies/trainer-review-authorization.policy.js';
import { TrainerReviewController } from '../../controllers/trainer-review.controller.js';
import type { TrainerReviewService } from '#core/trainer-onboarding/public-api';

describe('TrainerReviewController', () => {
  const service = { findPending: vi.fn(), decide: vi.fn() };
  const authorization = { authorize: vi.fn() };
  const controller = new TrainerReviewController(
    service as unknown as TrainerReviewService,
    authorization as never,
  );
  const actor = { id: 'operator', role: 'ADMIN' } as const;
  const principal = { ...actor, realm: 'admin', assurance: 'totp' } as const;
  const input = { reason: 'Verified supporting qualifications' };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
  });

  it('forwards the authenticated operator for a pending queue', async () => {
    service.findPending.mockResolvedValue([]);
    await expect(controller.findPending(actor)).resolves.toEqual([]);
    expect(service.findPending).toHaveBeenCalledWith(actor);
    expect(authorization.authorize).not.toHaveBeenCalled();
  });

  it.each([
    ['approve', 'APPROVE'],
    ['reject', 'REJECT'],
    ['revoke', 'REVOKE'],
  ] as const)(
    '%s passes only server-authenticated actor and reviewed decision',
    async (method, action) => {
      service.decide.mockResolvedValue({ id: 'application', status: action });
      await controller[method]('application', principal, input);
      expect(authorization.authorize).toHaveBeenCalledExactlyOnceWith(
        TrainerReviewAuthorizationPolicy,
        'requireDecide',
        principal,
      );
      expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
        service.decide.mock.invocationCallOrder[0]!,
      );
      expect(service.decide).toHaveBeenCalledWith('application', actor, action, input);
    },
  );

  it.each(['approve', 'reject', 'revoke'] as const)(
    'denies %s before service execution',
    async (method) => {
      authorization.authorize.mockRejectedValueOnce(
        new Error('Insufficient administrative permissions'),
      );
      await expect(controller[method]('application', principal, input)).rejects.toThrow(
        'Insufficient administrative permissions',
      );
      await expect(controller[method]('application', null, input)).rejects.toThrow(
        'Insufficient administrative permissions',
      );
      await expect(
        controller[method](
          'application',
          { realm: 'ordinary', role: 'ATHLETE', id: actor.id },
          input,
        ),
      ).rejects.toThrow('Insufficient administrative permissions');
      expect(authorization.authorize).toHaveBeenCalledTimes(1);
      expect(service.decide).not.toHaveBeenCalled();
    },
  );
});
