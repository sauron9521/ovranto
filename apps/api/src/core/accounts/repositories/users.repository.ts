import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UpdateMyWorkoutPreferencesDto } from '../dto/update-my-workout-preferences.dto.js';
import type { AdminUsersQuery } from '../dto/admin-users-query.dto.js';
import type {
  AccountCapabilityReadTransaction,
  AccountCapabilityTransaction,
} from '../types/account-capabilities.contract.js';
import { Prisma, type Role } from '#prisma/client';
import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import { PrismaService } from '#infra/database/index';
import { legacyMembershipPermitsLockedOwner } from '#common/rbac/legacy-admin-membership.policy';
import type { AdminPermission } from '#common/rbac/admin-permissions';
import { PASSWORD_ONLY_OWNER_FILTER } from '#common/auth/password-only-owner.filter';

import {
  profileAvatarOwnerSelect,
  userAvatarKeySelect,
  adminUserListSelect,
  adminUserDetailSelect,
  userEmailVerificationSelect,
  userSelect,
  userSelectWithCredentials,
  userWithProfileSelect,
  userWorkoutPreferencesSelect,
} from '../selects/user.select.js';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The service checks the authenticated actor's operator allowlist first.
   * Hold the current account's shared row lock through the administrative read;
   * suspension, deletion and role updates must serialize before or after it.
   * This read-only path never locks a target account.
   */
  private async assertCurrentAdminReadOperator(
    tx: Prisma.TransactionClient,
    operatorId: string,
    permission: AdminPermission,
  ) {
    const operators = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "users"
      WHERE "id" = ${operatorId}
        AND "deleted_at" IS NULL
        AND "status" = 'ACTIVE'
        AND "role" = 'ADMIN'
      FOR SHARE
    `;
    if (
      operators.length !== 1 ||
      !(await legacyMembershipPermitsLockedOwner(tx, operatorId, permission))
    ) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
  }

  /** Super-admin-only read projection. No credentials, profile or deletion metadata. */
  async listForAdmin(query: AdminUsersQuery, operatorId: string) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(query.role ? { role: query.role } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { email: { contains: query.search, mode: 'insensitive' } } : {}),
      ...(query.createdFrom || query.createdTo
        ? {
            createdAt: {
              ...(query.createdFrom ? { gte: new Date(query.createdFrom) } : {}),
              ...(query.createdTo ? { lte: new Date(query.createdTo) } : {}),
            },
          }
        : {}),
    };
    const skip = (query.page - 1) * query.limit;
    return this.prisma.$transaction(async (tx) => {
      await this.assertCurrentAdminReadOperator(tx, operatorId, 'admin.accounts.read');
      const data = await tx.user.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: adminUserListSelect,
      });
      const total = await tx.user.count({ where });

      return {
        data,
        meta: {
          total,
          skip,
          take: query.limit,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    });
  }

  /** Explicitly allowlisted operator details; never select credentials or profile data. */
  async findForAdminDetails(id: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertCurrentAdminReadOperator(tx, operatorId, 'admin.accounts.read');
      return tx.user.findUnique({
        where: { id, deletedAt: null },
        select: adminUserDetailSelect,
      });
    });
  }

  /**
   * A fixed rolling 30-day cohort, excluding deleted accounts. Return only
   * aggregate counts, never identity or profile rows. The caller must first
   * authorize the metrics permission using a trusted Admin principal.
   */
  async readRegistrationMetricsForAdmin(operatorId: string, asOf: Date) {
    const end = new Date(asOf.getTime());
    const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      throw new RangeError('Invalid registration metrics time');
    }
    return this.prisma.$transaction(
      async (tx) => {
        await this.assertCurrentAdminReadOperator(tx, operatorId, 'admin.metrics.read');
        const groups = await tx.user.groupBy({
          by: ['status'],
          where: { deletedAt: null, createdAt: { gte: start, lt: end } },
          _count: { _all: true },
        });
        const active = groups.find((group) => group.status === 'ACTIVE')?._count._all ?? 0;
        const suspended = groups.find((group) => group.status === 'SUSPENDED')?._count._all ?? 0;
        return {
          window: { from: start.toISOString(), toExclusive: end.toISOString() },
          registrations: active + suspended,
          activeRegistrations: active,
          suspendedRegistrations: suspended,
        };
      },
      { maxWait: 5_000, timeout: 5_000 },
    );
  }

  async create(email: string, passwordHash: string) {
    try {
      return await this.prisma.user.create({
        data: {
          email: normalizeEmail(email),
          passwordHash,
        },
        select: userSelect,
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2002')) {
        throw new ConflictException('User with the same email already exists');
      }

      throw error;
    }
  }

  /** Re-read persisted privilege state: sessions never decide capabilities. */
  async findCapabilitySnapshot(id: string, tx?: AccountCapabilityReadTransaction) {
    return (tx ?? this.prisma).user.findUnique({
      where: { id, deletedAt: null, status: 'ACTIVE' },
      select: {
        role: true,
        trainerProfile: { select: { isActive: true } },
      },
    });
  }

  /**
   * Transaction-scoped privilege snapshot for writes. Lock the parent User
   * first: FOR UPDATE also prevents a concurrent TrainerProfile INSERT from
   * inventing a new facet for a legacy TRAINER between the two reads.
   *
   * Hold FOR SHARE on the optional TrainerProfile until the caller commits:
   * moderation UPDATE/DELETE must then serialize before or after the write.
   * Do not replace these locks with an ordinary read or call outside tx.
   */
  async findCapabilitySnapshotForWrite(
    tx: AccountCapabilityTransaction,
    id: string,
    lockMode?: 'skip-locked',
  ) {
    // Resource-first callers must not introduce a reverse blocking dependency.
    // Missing or contested rows fail closed, never masquerade as approval.
    const skip = lockMode === 'skip-locked' ? Prisma.sql`SKIP LOCKED` : Prisma.empty;
    const users = await tx.$queryRaw<Array<{ role: Role }>>`
      SELECT "role"
      FROM "users"
      WHERE "id" = ${id}
        AND "deleted_at" IS NULL
        AND "status" = 'ACTIVE'
      FOR UPDATE ${skip}
    `;

    if (users.length !== 1) return null;

    const profiles = await tx.$queryRaw<Array<{ isActive: boolean }>>`
      SELECT "is_active" AS "isActive"
      FROM "trainer_profiles"
      WHERE "user_id" = ${id}
      FOR SHARE ${skip}
    `;

    if (lockMode === 'skip-locked' && profiles.length === 0) {
      // A locked existing profile may have been skipped; do not fall back
      // to legacy Trainer eligibility. Parent FOR UPDATE prevents new inserts.
      const existing = await tx.trainerProfile.findUnique({
        where: { userId: id },
        select: { id: true },
      });
      if (existing) return null;
    }

    return {
      role: users[0]!.role,
      trainerProfile: profiles[0] ?? null,
    };
  }

  async findMe(id: string) {
    return this.prisma.user.findUnique({
      where: { id, deletedAt: null, status: 'ACTIVE' },
      select: userWithProfileSelect,
    });
  }

  /** A null preference returns locale selection to the device/browser. */
  async updateMyPreferences(userId: string, preferredLocale: 'uk' | 'en' | null) {
    try {
      return await this.prisma.user.update({
        where: { id: userId, deletedAt: null, status: 'ACTIVE' },
        data: { preferredLocale },
        select: userWithProfileSelect,
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2025')) {
        throw new NotFoundException('User not found');
      }
      throw error;
    }
  }

  async findMyWorkoutPreferences(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId, deletedAt: null, status: 'ACTIVE' },
      select: userWorkoutPreferencesSelect,
    });
  }

  async updateMyWorkoutPreferences(userId: string, input: UpdateMyWorkoutPreferencesDto) {
    try {
      return await this.prisma.user.update({
        where: { id: userId, deletedAt: null, status: 'ACTIVE' },
        data: {
          ...(input.autoRestTimer !== undefined ? { autoRestTimer: input.autoRestTimer } : {}),
          ...(input.restDurationSeconds !== undefined
            ? { restDurationSeconds: input.restDurationSeconds }
            : {}),
        },
        select: userWorkoutPreferencesSelect,
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2025')) {
        throw new NotFoundException('User not found');
      }
      throw error;
    }
  }

  /**
   * Import explicit legacy values only while each field is still NULL.
   * Conditional UPDATE predicates are rechecked by PostgreSQL after a
   * concurrent row update. Both fields and the final read share one transaction.
   */
  async initializeMyWorkoutPreferences(userId: string, input: UpdateMyWorkoutPreferencesDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const where = { id: userId, deletedAt: null, status: 'ACTIVE' } as const;
        if (input.autoRestTimer !== undefined) {
          await tx.user.updateMany({
            where: { ...where, autoRestTimer: null },
            data: { autoRestTimer: input.autoRestTimer },
          });
        }
        if (input.restDurationSeconds !== undefined) {
          await tx.user.updateMany({
            where: { ...where, restDurationSeconds: null },
            data: { restDurationSeconds: input.restDurationSeconds },
          });
        }
        const preferences = await tx.user.findUnique({
          where,
          select: userWorkoutPreferencesSelect,
        });
        if (!preferences) throw new NotFoundException('User not found');
        return preferences;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async upsertMyProfile(userId: string, data: Prisma.ProfileCreateWithoutUserInput) {
    try {
      // One atomic upsert, safe when two requests create a missing profile.
      return await this.prisma.user.update({
        where: { id: userId, deletedAt: null, status: 'ACTIVE' },
        data: {
          profile: {
            upsert: { create: data, update: data },
          },
        },
        select: userWithProfileSelect,
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2025')) {
        throw new NotFoundException('User not found');
      }
      throw error;
    }
  }

  /**
   * Row-lock the user before changing an avatar reference.
   * Concurrent uploads, deletes and legacy avatarUrl PATCHes serialize
   * through this lock; the caller deletes the old managed blob after commit.
   */
  async replaceAvatar(
    userId: string,
    data: Prisma.ProfileCreateWithoutUserInput,
    avatarKey: string | null,
    skipMissingProfile = false,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "users"
        WHERE "id" = ${userId} AND "deleted_at" IS NULL AND "status" = 'ACTIVE'
        FOR UPDATE
      `;

      if (rows.length !== 1) {
        throw new NotFoundException('User not found');
      }

      const current = await tx.user.findUnique({
        where: { id: userId },
        select: userAvatarKeySelect,
      });
      const previousKey = current?.profile?.avatarKey ?? null;

      // DELETE on a user without a profile must not create a blank row.
      if (skipMissingProfile && !current?.profile) {
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: userWithProfileSelect,
        });
        return { user, previousKey };
      }

      const user = await tx.user.update({
        where: { id: userId, deletedAt: null, status: 'ACTIVE' },
        data: {
          profile: {
            upsert: {
              create: { ...data, avatarKey },
              update: { ...data, avatarKey },
            },
          },
        },
        select: userWithProfileSelect,
      });

      return { user, previousKey };
    });
  }

  /** Public image lookup: exposes no account data, blocks orphaned keys. */
  async isCurrentAvatar(key: string): Promise<boolean> {
    const profile = await this.prisma.profile.findUnique({
      where: { avatarKey: key },
      select: profileAvatarOwnerSelect,
    });

    return Boolean(profile && profile.user.deletedAt === null && profile.user.status === 'ACTIVE');
  }

  /** Transactional mail uses the persisted account setting, not link/query language hints. */
  async getPreferredMailLocale(email: string): Promise<'uk' | 'en'> {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(email), deletedAt: null, status: 'ACTIVE' },
      select: { preferredLocale: true },
    });
    return user?.preferredLocale === 'en' ? 'en' : 'uk';
  }

  async findUserByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email: normalizeEmail(email) },
      select: userSelect,
    });
  }

  async findUserById(id: string) {
    return this.prisma.user.findUnique({
      where: { id, deletedAt: null, status: 'ACTIVE' },
      select: userSelect,
    });
  }

  /**
   * A signed JWT must have been issued strictly after the account's latest
   * suspension/reactivation fence. JWT iat uses whole seconds: tokens in
   * the same second as the fence fail closed instead of reviving.
   */
  async findUserForJwtAuth(id: string, issuedAt?: number) {
    const validTime =
      typeof issuedAt === 'number' &&
      Number.isSafeInteger(issuedAt) &&
      issuedAt >= 0 &&
      issuedAt <= 8_640_000_000_000;
    return this.prisma.user.findUnique({
      where: {
        id,
        deletedAt: null,
        status: 'ACTIVE',
        AND: [PASSWORD_ONLY_OWNER_FILTER],
        OR: validTime
          ? [{ authInvalidatedAt: null }, { authInvalidatedAt: { lt: new Date(issuedAt * 1000) } }]
          : [{ authInvalidatedAt: null }],
      },
      select: userSelect,
    });
  }

  async findCredentials(email: string) {
    return this.prisma.user.findUnique({
      where: { email: normalizeEmail(email), deletedAt: null, status: 'ACTIVE' },
      select: userSelectWithCredentials,
    });
  }

  async updatePassHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({
      where: { id, deletedAt: null, status: 'ACTIVE' },
      data: { passwordHash },
      select: userSelect,
    });
  }

  // relocation SERVICE AUTH?
  async checkEmail(email: string): Promise<void> {
    const user = await this.findUserByEmail(email);
    if (user) {
      throw new ConflictException('User with the same email already exists');
    }
  }

  // relocation SERVICE AUTH?
  async markEmailVerified(userId: string, email: string): Promise<boolean> {
    const user = await this.findUserById(userId);
    if (!user) {
      throw new NotFoundException();
    }

    if (user.email !== email) {
      return false;
    }
    await this.prisma.user.update({
      where: { id: userId, deletedAt: null, status: 'ACTIVE' },
      data: { emailVerified: true },
      select: userEmailVerificationSelect,
    });
    return true;
  }
}

function normalizeEmail(email: string): string {
  return email.trim().normalize('NFC').toLowerCase();
}
