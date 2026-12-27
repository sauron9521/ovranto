import 'reflect-metadata';

import { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { TrainerReviewService } from '#core/trainer-onboarding/public-api';
import { TrainerReviewAuthorizationPolicy } from '../policies/trainer-review-authorization.policy.js';

const operator = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const other = 'c09d7567-626e-45d8-99f1-829ce4204fbd';
const admin = (id: string): HttpAuthorizationPrincipal => ({
  realm: 'admin',
  id,
  role: 'ADMIN',
  assurance: 'legacy-password',
});

describe('trainer review queue and decision authorization', () => {
  let module: TestingModule;
  let service: AuthorizationService;
  const config = new ConfigService();
  const repository = {
    findPending: vi.fn().mockResolvedValue([]),
    decide: vi.fn().mockResolvedValue({ kind: 'ok', record: { id: 'application' } }),
  };
  const legacy = new TrainerReviewService(repository as never, config, {
    record: vi.fn(),
  } as never);

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [TrainerReviewAuthorizationPolicy, { provide: ConfigService, useValue: config }],
    }).compile();
    await module.init();
    service = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each([operator, '', operator + ',invalid', operator + ',' + operator])(
    'matches the existing service permission for allowlist %s',
    async (allowlist) => {
      config.set('SUPERADMIN_USER_IDS', allowlist);
      for (const principal of [admin(operator), admin(other)]) {
        repository.findPending.mockClear();
        let expected: boolean;
        try {
          await legacy.findPending(principal);
          expected = true;
        } catch (error) {
          if (!(error instanceof ForbiddenException)) throw error;
          expected = false;
        }
        expect(await service.can(TrainerReviewAuthorizationPolicy, 'readPending', principal)).toBe(
          expected,
        );
        expect(repository.findPending).toHaveBeenCalledTimes(expected ? 1 : 0);
        repository.decide.mockClear();
        for (const action of ['APPROVE', 'REJECT', 'REVOKE'] as const) {
          if (expected)
            await expect(
              legacy.decide('application', principal, action, {
                reason: 'Verified qualifications',
              }),
            ).resolves.toEqual({ id: 'application' });
          else
            await expect(
              legacy.decide('application', principal, action, {
                reason: 'Verified qualifications',
              }),
            ).rejects.toThrow('Insufficient administrative permissions');
          expect(await service.can(TrainerReviewAuthorizationPolicy, 'decide', principal)).toBe(
            expected,
          );
        }
        expect(repository.decide).toHaveBeenCalledTimes(expected ? 3 : 0);
      }
    },
  );

  it('denies guests and ordinary identities even if allowlisted', async () => {
    config.set('SUPERADMIN_USER_IDS', operator);
    for (const principal of [
      null,
      { realm: 'ordinary', id: operator, role: 'ATHLETE' } as const,
      { realm: 'ordinary', id: operator, role: 'TRAINER' } as const,
    ]) {
      expect(await service.can(TrainerReviewAuthorizationPolicy, 'readPending', principal)).toBe(
        false,
      );
      expect(await service.can(TrainerReviewAuthorizationPolicy, 'decide', principal)).toBe(false);
    }
  });

  it('preserves the existing denial message and reevaluates the allowlist for TOTP principals', async () => {
    const principal = { ...admin(operator), assurance: 'totp' } as const;
    config.set('SUPERADMIN_USER_IDS', operator);
    expect(
      await service.can(TrainerReviewAuthorizationPolicy, 'requireReadPending', principal),
    ).toBe(true);
    await expect(
      service.authorize(TrainerReviewAuthorizationPolicy, 'requireDecide', principal),
    ).resolves.toBeUndefined();
    config.set('SUPERADMIN_USER_IDS', '');
    await expect(
      service.can(TrainerReviewAuthorizationPolicy, 'requireReadPending', principal),
    ).rejects.toThrow('Insufficient administrative permissions');
    await expect(
      service.authorize(TrainerReviewAuthorizationPolicy, 'requireDecide', principal),
    ).rejects.toThrow('Insufficient administrative permissions');
  });

  it('retains the transactional persisted operator rejection after an allowed read ability', async () => {
    config.set('SUPERADMIN_USER_IDS', operator);
    repository.findPending.mockClear();
    repository.findPending.mockResolvedValueOnce(null);
    expect(
      await service.can(TrainerReviewAuthorizationPolicy, 'requireReadPending', admin(operator)),
    ).toBe(true);
    await expect(legacy.findPending(admin(operator))).rejects.toThrow('Invalid reviewer');
    expect(repository.findPending).toHaveBeenCalledExactlyOnceWith(operator);
    // An authorized but empty queue is a successful result, unlike a denied read.
    await expect(legacy.findPending(admin(operator))).resolves.toEqual([]);
  });

  it('retains the existing transaction-level rejection after an allowed decision ability', async () => {
    config.set('SUPERADMIN_USER_IDS', operator);
    repository.decide.mockResolvedValueOnce({ kind: 'forbidden' });
    await expect(
      service.authorize(TrainerReviewAuthorizationPolicy, 'requireDecide', admin(operator)),
    ).resolves.toBeUndefined();
    await expect(
      legacy.decide('application', admin(operator), 'APPROVE', {
        reason: 'Verified qualifications',
      }),
    ).rejects.toThrow('Invalid reviewer');
  });
});
