import { describe, expect, it, vi } from 'vitest';

import { Prisma } from '#prisma/client';
import { TrainerReviewRepository } from '../repositories/trainer-review.repository.js';

function rawFailure(kind: string, originalCode: string) {
  return new Prisma.PrismaClientKnownRequestError('Private database message', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { driverAdapterError: { cause: { kind, originalCode } } },
  });
}

function decideWithRejectedTransaction(error: unknown) {
  const transaction = vi.fn().mockRejectedValue(error);
  const repository = new TrainerReviewRepository({ $transaction: transaction } as never);
  return repository.decide('application', 'reviewer', 'APPROVE', 'Verified qualifications');
}

describe('trainer review raw-query serialization conflict', () => {
  it('maps the exact generated-client PostgreSQL 40001 after rollback', async () => {
    await expect(
      decideWithRejectedTransaction(rawFailure('TransactionWriteConflict', '40001')),
    ).resolves.toEqual({ kind: 'concurrent' });
  });

  it.each([
    rawFailure('TransactionWriteConflict', '40P01'),
    rawFailure('RawDatabaseError', '40001'),
    rawFailure('RawDatabaseError', '42601'),
    new Prisma.PrismaClientKnownRequestError('40001', {
      code: 'P2010',
      clientVersion: 'test',
    }),
    new Prisma.PrismaClientKnownRequestError('40001', {
      code: 'P2034',
      clientVersion: 'test',
    }),
    {
      code: 'P2010',
      meta: {
        driverAdapterError: { cause: { kind: 'TransactionWriteConflict', originalCode: '40001' } },
      },
    },
  ])('preserves unrelated failures for their existing handling (%#)', async (error) => {
    await expect(decideWithRejectedTransaction(error)).rejects.toBe(error);
  });
});
