import { describe, expect, expectTypeOf, it } from 'vitest';

import type { TrainerApplicationStatus as PersistenceTrainerApplicationStatus } from '#prisma/client';
import type { TrainerApplicationStatus } from '../domain/trainer-application.lifecycle.js';
import { nextTrainerApplicationStatus } from '../domain/trainer-application.lifecycle.js';

describe('trainer application lifecycle', () => {
  it('matches the persistence status contract', () => {
    expectTypeOf<TrainerApplicationStatus>().toEqualTypeOf<PersistenceTrainerApplicationStatus>();
  });

  it('supports only reviewed approval/rejection and revocation', () => {
    expect(nextTrainerApplicationStatus('PENDING', 'APPROVE')).toBe('APPROVED');
    expect(nextTrainerApplicationStatus('PENDING', 'REJECT')).toBe('REJECTED');
    expect(nextTrainerApplicationStatus('APPROVED', 'REVOKE')).toBe('REVOKED');
  });

  it.each([
    ['PENDING', 'REVOKE'],
    ['APPROVED', 'APPROVE'],
    ['APPROVED', 'REJECT'],
    ['REJECTED', 'APPROVE'],
    ['REJECTED', 'REJECT'],
    ['REJECTED', 'REVOKE'],
    ['REVOKED', 'APPROVE'],
    ['REVOKED', 'REJECT'],
    ['REVOKED', 'REVOKE'],
  ] as const)('rejects %s → %s', (status, action) => {
    expect(() => nextTrainerApplicationStatus(status, action)).toThrow(
      'Invalid trainer application status transition',
    );
  });
});
