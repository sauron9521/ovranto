import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import { WorkoutTemplatesRepository } from '../repositories/workout-templates.repository.js';

describe('Owned workout template read snapshot', () => {
  const ownerId = 'owner';
  const tx = {
    templateFolder: { findFirst: vi.fn() },
    workoutTemplate: { findFirst: vi.fn(), count: vi.fn(), findMany: vi.fn() },
  };
  const prisma = { $transaction: vi.fn() };
  const caps = { getAccountCapabilities: vi.fn(), getAccountCapabilitiesForWrite: vi.fn() };
  const repository = new WorkoutTemplatesRepository(prisma as unknown as PrismaService, caps);
  const allowed = { athlete: true, trainer: false, admin: false };
  const query = { page: 1, limit: 20, status: 'active' as const, folderId: 'folder' };
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(
      async (work: (transaction: typeof tx) => Promise<unknown>) => work(tx),
    );
    caps.getAccountCapabilities.mockResolvedValue(allowed);
    tx.templateFolder.findFirst.mockResolvedValue({ id: 'folder', ownerId, archivedAt: null });
    tx.workoutTemplate.count.mockResolvedValue(0);
    tx.workoutTemplate.findMany.mockResolvedValue([]);
    tx.workoutTemplate.findFirst.mockResolvedValue(null);
  });
  it.each(['list', 'detail'] as const)(
    'denies %s before reading resources when the transaction snapshot denies capability',
    async (operation) => {
      caps.getAccountCapabilities.mockImplementation(async (_id, transaction) =>
        transaction === tx ? { athlete: false, trainer: false, admin: true } : allowed,
      );
      await expect(
        operation === 'list'
          ? repository.list(ownerId, query)
          : repository.findOne(ownerId, 'template'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(caps.getAccountCapabilities).toHaveBeenCalledExactlyOnceWith(ownerId, tx);
      expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      });
      expect(tx.templateFolder.findFirst).not.toHaveBeenCalled();
      expect(tx.workoutTemplate.count).not.toHaveBeenCalled();
      expect(tx.workoutTemplate.findMany).not.toHaveBeenCalled();
      expect(tx.workoutTemplate.findFirst).not.toHaveBeenCalled();
      expect(caps.getAccountCapabilitiesForWrite).not.toHaveBeenCalled();
    },
  );
  it('checks capability before folder lookup and pagination in the same snapshot', async () => {
    await expect(repository.list(ownerId, query)).resolves.toEqual({
      data: [],
      meta: { total: 0, skip: 0, take: 20, totalPages: 0 },
    });
    expect(caps.getAccountCapabilities).toHaveBeenCalledExactlyOnceWith(ownerId, tx);
    expect(caps.getAccountCapabilities.mock.invocationCallOrder[0]).toBeLessThan(
      tx.templateFolder.findFirst.mock.invocationCallOrder[0]!,
    );
    expect(tx.workoutTemplate.count).toHaveBeenCalledWith({
      where: { ownerId, folderId: 'folder', archivedAt: null },
    });
  });
  it('preserves owner-scoped not found after a successful capability check', async () => {
    await expect(repository.findOne(ownerId, 'foreign')).rejects.toBeInstanceOf(NotFoundException);
    expect(caps.getAccountCapabilities).toHaveBeenCalledExactlyOnceWith(ownerId, tx);
    expect(tx.workoutTemplate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'foreign', ownerId } }),
    );
  });
});
