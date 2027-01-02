import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import { TemplateFoldersRepository } from '../repositories/template-folders.repository.js';
import { TemplateFoldersService } from '../services/template-folders.service.js';

describe('Template folder persistence guard', () => {
  const ownerId = 'owner';
  const row = {
    id: 'a',
    ownerId,
    name: 'Strength',
    sortOrder: 2,
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const visible = {
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    archivedAt: null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  const model = {
    count: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
  const tx = { templateFolder: model, workoutTemplate: { count: vi.fn() } };
  const prisma = { templateFolder: model, $transaction: vi.fn() };
  const caps = { getAccountCapabilities: vi.fn(), getAccountCapabilitiesForWrite: vi.fn() };
  const service = new TemplateFoldersService(
    new TemplateFoldersRepository(prisma as unknown as PrismaService, caps),
  );
  const allowed = { athlete: true, trainer: false, admin: false };
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(
      async (work: ((transaction: typeof tx) => Promise<unknown>) | Promise<unknown>[]) =>
        Array.isArray(work) ? Promise.all(work) : work(tx),
    );
    caps.getAccountCapabilities.mockResolvedValue(allowed);
    caps.getAccountCapabilitiesForWrite.mockResolvedValue(allowed);
    model.count.mockResolvedValue(1);
    model.findFirst.mockResolvedValue(row);
    model.findMany.mockResolvedValue([visible]);
    model.create.mockResolvedValue(visible);
    model.update.mockResolvedValue(visible);
    tx.workoutTemplate.count.mockResolvedValue(0);
  });
  it('redacts owner and uses scoped queries and consistent pagination', async () => {
    expect(await service.findOne(ownerId, 'a')).toEqual(visible);
    expect(model.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'a', ownerId } }),
    );
    expect(await service.list(ownerId, { page: 2, limit: 10, status: 'all' })).toEqual({
      data: [visible],
      meta: { total: 1, skip: 10, take: 10, totalPages: 1 },
    });
    expect(model.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId }, skip: 10, take: 10 }),
    );
    await service.list(ownerId, { page: 1, limit: 20, status: 'archived' });
    expect(model.count).toHaveBeenLastCalledWith({ where: { ownerId, archivedAt: { not: null } } });
  });
  it.each(['list', 'detail'] as const)(
    'denies %s when the transaction snapshot denies capability',
    async (operation) => {
      caps.getAccountCapabilities.mockImplementation(async (_id, transaction) =>
        transaction === tx ? { athlete: false, trainer: false, admin: true } : allowed,
      );
      await expect(
        operation === 'list'
          ? service.list(ownerId, { page: 1, limit: 20, status: 'active' })
          : service.findOne(ownerId, 'a'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(caps.getAccountCapabilities).toHaveBeenCalledExactlyOnceWith(ownerId, tx);
      expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      });
      expect(model.count).not.toHaveBeenCalled();
      expect(model.findMany).not.toHaveBeenCalled();
      expect(model.findFirst).not.toHaveBeenCalled();
    },
  );
  it('fails closed on fresh read or locked write capability denial', async () => {
    caps.getAccountCapabilities.mockResolvedValue({ athlete: false, trainer: false, admin: true });
    caps.getAccountCapabilitiesForWrite.mockResolvedValue({
      athlete: false,
      trainer: false,
      admin: true,
    });
    await expect(
      service.list(ownerId, { page: 1, limit: 20, status: 'active' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(ownerId, { name: 'Denied' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(caps.getAccountCapabilitiesForWrite).toHaveBeenCalledExactlyOnceWith(tx, ownerId);
    expect(model.count).not.toHaveBeenCalled();
    expect(model.create).not.toHaveBeenCalled();
  });
  it('appends after the current last position under the owner lock and bounds list size', async () => {
    await service.create(ownerId, { name: 'New folder' });
    expect(caps.getAccountCapabilitiesForWrite.mock.invocationCallOrder[0]).toBeLessThan(
      model.count.mock.invocationCallOrder[0]!,
    );
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ownerId, name: 'New folder', sortOrder: 3 } }),
    );
    model.count.mockResolvedValue(100);
    await expect(service.create(ownerId, { name: 'Limit' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    model.count.mockResolvedValue(1);
    model.findFirst.mockResolvedValue({ sortOrder: 2147483647 });
    await expect(service.create(ownerId, { name: 'Overflow' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    model.findFirst.mockResolvedValue(null);
    await service.create(ownerId, { name: 'First' });
    expect(model.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { ownerId, name: 'First', sortOrder: 0 } }),
    );
  });
  it('hides missing ownership and forbids archived and nonempty modifications', async () => {
    model.findFirst.mockResolvedValue(null);
    await expect(service.findOne(ownerId, 'foreign')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(ownerId, 'foreign', { name: 'Denied' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    model.findFirst.mockResolvedValue({ ...row, archivedAt: new Date() });
    await expect(service.update(ownerId, 'a', { name: 'Denied' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    model.findFirst.mockResolvedValue(row);
    tx.workoutTemplate.count.mockResolvedValue(1);
    await expect(service.archive(ownerId, 'a')).rejects.toBeInstanceOf(ConflictException);
    expect(model.update).not.toHaveBeenCalled();
    tx.workoutTemplate.count.mockResolvedValue(0);
    await service.archive(ownerId, 'a');
    expect(model.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'a', ownerId, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      }),
    );
    await service.update(ownerId, 'a', { name: 'New name' });
    expect(model.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { name: 'New name' } }),
    );
  });
  it('does not reorder stale, oversized, invalid or unchanged lists; compacts gaps', async () => {
    await expect(
      service.reorder(ownerId, { expectedIds: [], folderIds: [] }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.reorder(ownerId, { expectedIds: ['a'], folderIds: ['foreign'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    model.findMany.mockResolvedValue(Array(101).fill(visible));
    await expect(
      service.reorder(ownerId, { expectedIds: [], folderIds: [] }),
    ).rejects.toBeInstanceOf(ConflictException);
    model.findMany.mockResolvedValue([{ ...visible, sortOrder: 2147483647 }]);
    await expect(
      service.reorder(ownerId, { expectedIds: ['a'], folderIds: ['a'] }),
    ).rejects.toBeInstanceOf(ConflictException);
    model.findMany.mockResolvedValue([{ ...visible, sortOrder: 0 }]);
    await service.reorder(ownerId, { expectedIds: ['a'], folderIds: ['a'] });
    expect(model.update).not.toHaveBeenCalled();
    model.findMany.mockResolvedValue([visible]);
    await service.reorder(ownerId, { expectedIds: ['a'], folderIds: ['a'] });
    expect(model.update).toHaveBeenCalledTimes(2);
    expect(model.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { sortOrder: 0 } }),
    );
  });
  it.each(['P2002', 'P2025', 'P2034'])(
    'maps known transactional conflict %s without retries',
    async (code) => {
      model.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('conflict', { code, clientVersion: 'test' }),
      );
      await expect(service.create(ownerId, { name: 'New' })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(model.create).toHaveBeenCalledTimes(1);
    },
  );
  it('propagates unexpected failures without disguising them as a conflict', async () => {
    const error = new Error('database unavailable');
    model.create.mockRejectedValue(error);
    await expect(service.create(ownerId, { name: 'New' })).rejects.toBe(error);
  });
});
