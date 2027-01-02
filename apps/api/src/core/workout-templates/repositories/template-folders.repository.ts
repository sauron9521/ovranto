import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '#prisma/client';
import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import { PrismaService } from '#infra/database/index';
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import {
  folderArchiveAccess,
  templateAccess,
  type TemplateAccess,
  type TemplatePrincipal,
} from '../domain/template-ownership.policy.js';
import type {
  TemplateFolderListDto,
  ReorderTemplateFoldersDto,
} from '../dto/template-folder.dto.js';

const folderSelect = {
  id: true,
  name: true,
  sortOrder: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TemplateFolderSelect;
const scopedSelect = { ...folderSelect, ownerId: true } satisfies Prisma.TemplateFolderSelect;
const maxActiveFolders = 100;
const intMax = 2147483647;
function enforce(access: TemplateAccess | 'not_empty'): void {
  if (access === 'allowed') return;
  if (access === 'forbidden')
    throw new ForbiddenException('Workout template library is not available');
  if (access === 'not_found') throw new NotFoundException('Template folder not found');
  throw new ConflictException(
    access === 'not_empty'
      ? 'Move or archive active templates before archiving the folder'
      : 'Template folder is archived',
  );
}
function visible(row: Prisma.TemplateFolderGetPayload<{ select: typeof scopedSelect }>) {
  const { ownerId: _ownerId, ...result } = row;
  return result;
}

@Injectable()
export class TemplateFoldersRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_CAPABILITIES_READER) private readonly capabilities: AccountCapabilitiesReader,
  ) {}
  private async readPrincipal(
    ownerId: string,
    tx: Prisma.TransactionClient,
  ): Promise<TemplatePrincipal> {
    const caps = await this.capabilities.getAccountCapabilities(ownerId, tx);
    const principal = { id: ownerId, canUseLibrary: caps.athlete && !caps.admin };
    if (!principal.canUseLibrary) enforce('forbidden');
    return principal;
  }
  private async write<T>(
    ownerId: string,
    work: (tx: Prisma.TransactionClient, principal: TemplatePrincipal) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const caps = await this.capabilities.getAccountCapabilitiesForWrite(tx, ownerId);
        const principal = { id: ownerId, canUseLibrary: caps.athlete && !caps.admin };
        if (!principal.canUseLibrary) enforce('forbidden');
        return work(tx, principal);
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2002', 'P2025', 'P2034'))
        throw new ConflictException('Folder library changed; reload before retrying');
      throw error;
    }
  }
  async list(ownerId: string, query: TemplateFolderListDto) {
    const where: Prisma.TemplateFolderWhereInput = {
      ownerId,
      ...(query.status === 'all'
        ? {}
        : { archivedAt: query.status === 'active' ? null : { not: null } }),
    };
    const skip = (query.page - 1) * query.limit;
    return this.prisma.$transaction(
      async (tx) => {
        await this.readPrincipal(ownerId, tx);
        const total = await tx.templateFolder.count({ where });
        const data = await tx.templateFolder.findMany({
          where,
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          skip,
          take: query.limit,
          select: folderSelect,
        });
        return {
          data,
          meta: { total, skip, take: query.limit, totalPages: Math.ceil(total / query.limit) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async findOne(ownerId: string, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const principal = await this.readPrincipal(ownerId, tx);
        const row = await tx.templateFolder.findFirst({
          where: { id, ownerId },
          select: scopedSelect,
        });
        enforce(templateAccess(principal, row, 'read'));
        return visible(row!);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  create(ownerId: string, name: string) {
    return this.write(ownerId, async (tx) => {
      const where = { ownerId, archivedAt: null };
      const count = await tx.templateFolder.count({ where });
      if (count >= maxActiveFolders) throw new ConflictException('Active folder limit reached');
      const last = await tx.templateFolder.findFirst({
        where,
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      const sortOrder = (last?.sortOrder ?? -1) + 1;
      if (sortOrder > intMax) throw new ConflictException('Folder order must be compacted');
      return tx.templateFolder.create({ data: { ownerId, name, sortOrder }, select: folderSelect });
    });
  }
  update(ownerId: string, id: string, name: string) {
    return this.write(ownerId, async (tx, principal) => {
      const row = await tx.templateFolder.findFirst({
        where: { id, ownerId },
        select: scopedSelect,
      });
      enforce(templateAccess(principal, row, 'write'));
      return tx.templateFolder.update({
        where: { id, ownerId, archivedAt: null },
        data: { name },
        select: folderSelect,
      });
    });
  }
  archive(ownerId: string, id: string) {
    return this.write(ownerId, async (tx, principal) => {
      const row = await tx.templateFolder.findFirst({
        where: { id, ownerId },
        select: scopedSelect,
      });
      enforce(templateAccess(principal, row, 'write'));
      const activeCount = await tx.workoutTemplate.count({
        where: { ownerId, folderId: id, archivedAt: null },
      });
      enforce(folderArchiveAccess(principal, row, activeCount));
      return tx.templateFolder.update({
        where: { id, ownerId, archivedAt: null },
        data: { archivedAt: new Date() },
        select: folderSelect,
      });
    });
  }
  reorder(ownerId: string, input: ReorderTemplateFoldersDto) {
    return this.write(ownerId, async (tx) => {
      const where = { ownerId, archivedAt: null };
      const rows = await tx.templateFolder.findMany({
        where,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        take: maxActiveFolders + 1,
        select: folderSelect,
      });
      if (rows.length > maxActiveFolders) throw new ConflictException('Folder order exceeds limit');
      const current = rows.map((row) => row.id);
      if (
        current.length !== input.expectedIds.length ||
        current.some((id, i) => id !== input.expectedIds[i])
      )
        throw new ConflictException('Folder order changed; reload before retrying');
      if (
        input.folderIds.length !== current.length ||
        new Set(input.folderIds).size !== current.length ||
        input.folderIds.some((id) => !current.includes(id))
      )
        throw new BadRequestException('Folder order must include every active folder exactly once');
      // Avoid unique-index collisions, including when existing positions have gaps.
      const offset = Math.max(-1, ...rows.map((row) => row.sortOrder)) + 1;
      if (offset + rows.length > intMax)
        throw new ConflictException('Folder order exceeds supported range');
      if (rows.every((row, i) => row.id === input.folderIds[i] && row.sortOrder === i))
        return { data: rows };
      for (const [index, id] of input.folderIds.entries())
        await tx.templateFolder.update({
          where: { id, ownerId, archivedAt: null },
          data: { sortOrder: offset + index },
        });
      for (const [index, id] of input.folderIds.entries())
        await tx.templateFolder.update({
          where: { id, ownerId, archivedAt: null },
          data: { sortOrder: index },
        });
      return {
        data: await tx.templateFolder.findMany({
          where,
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: folderSelect,
        }),
      };
    });
  }
}
