import { AuthenticationStorage } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';

import type { Prisma } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import { PrismaMfaStore } from '../stores/prisma-mfa.store.js';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';

function setup() {
  const tx = {
    $queryRaw: vi.fn((_sql: TemplateStringsArray, id: string) => Promise.resolve([{ id }])),
    mfaRecoveryCode: {
      count: vi.fn().mockResolvedValue(1),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const database = {
    $transaction: vi.fn((work: (client: Prisma.TransactionClient) => Promise<unknown>) =>
      work(tx as unknown as Prisma.TransactionClient),
    ),
  };
  const store = new PrismaMfaStore(
    database as unknown as PrismaService,
    new AuthenticationStorage(),
  );
  return { store, database, tx };
}

describe('cross-account MFA transaction locks (internal, unrouted)', () => {
  it.each([
    [first, second],
    [second, first],
  ] as const)('locks in stable order with owner %s and target %s', async (owner, target) => {
    const { store, database, tx } = setup();
    const work = vi.fn(async (client, bound) => {
      expect(client).toBe(tx);
      expect(tx.$queryRaw.mock.calls.map(([, id]) => id)).toEqual([first, second]);
      expect(await bound.countRecoveryCodes(owner)).toBe(1);
      await expect(bound.countRecoveryCodes(target)).rejects.toThrow('MFA owner mismatch');
      await expect(bound.saveRecoveryCodes(target, ['rc1.fixture'])).rejects.toThrow(
        'MFA owner mismatch',
      );
      await bound.saveRecoveryCodes(owner, ['rc1.fixture']);
      return 'complete';
    });
    expect(await store.withLockedOwnerAndTarget(owner, target, work)).toBe('complete');
    expect(database.$transaction).toHaveBeenCalledOnce();
    expect(work).toHaveBeenCalledOnce();
    for (const [sql, id] of tx.$queryRaw.mock.calls) {
      expect(sql.join(' ')).toContain('FOR UPDATE');
      if (id === owner) {
        expect(sql.join(' ')).toContain("'ACTIVE'");
        expect(sql.join(' ')).toContain('deleted_at');
      } else {
        expect(sql.join(' ')).not.toContain('status');
      }
    }
    expect(tx.mfaRecoveryCode.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: owner },
    });
    expect(tx.mfaRecoveryCode.createMany).toHaveBeenCalledExactlyOnceWith({
      data: [{ userId: owner, hash: 'rc1.fixture' }],
    });
  });

  it('fails closed for an unavailable owner without invoking the callback', async () => {
    const { store, tx } = setup();
    tx.$queryRaw.mockResolvedValueOnce([{ id: first }]).mockResolvedValueOnce([]);
    const work = vi.fn();
    await expect(store.withLockedOwnerAndTarget(second, first, work)).rejects.toMatchObject({
      status: 401,
    });
    expect(work).not.toHaveBeenCalled();
  });

  it('defers missing target handling to the authorized command', async () => {
    const { store, tx } = setup();
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: second }]);
    const work = vi.fn().mockResolvedValue('checked by caller');
    expect(await store.withLockedOwnerAndTarget(second, first, work)).toBe('checked by caller');
    expect(work).toHaveBeenCalledOnce();
  });

  it.each([
    ['', second],
    [first, ''],
    [first, first],
  ])('rejects invalid participants before opening a transaction', async (owner, target) => {
    const { store, database } = setup();
    const work = vi.fn();
    await expect(store.withLockedOwnerAndTarget(owner!, target!, work)).rejects.toThrow(
      'Distinct MFA owner and command target required',
    );
    expect(database.$transaction).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it('preserves the existing single-owner transaction path', async () => {
    const { store, database, tx } = setup();
    await store.withLockedOwner(first, async (client, bound) => {
      expect(client).toBe(tx);
      expect(await bound.countRecoveryCodes(first)).toBe(1);
      await expect(bound.countRecoveryCodes(second)).rejects.toThrow('MFA owner mismatch');
    });
    expect(database.$transaction).toHaveBeenCalledOnce();
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.$queryRaw.mock.calls[0]?.[1]).toBe(first);
  });
});
