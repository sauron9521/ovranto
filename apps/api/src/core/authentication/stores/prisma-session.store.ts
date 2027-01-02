import { Injectable, UnauthorizedException } from '@nestjs/common';
import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';
import { Prisma } from '#prisma/client';
import { authSessionSelect } from '../selects/auth-session.select.js';
import { toSessionRecord } from '../mappers/auth-session.mapper.js';
import {
  capAdminSessionExpiry,
  isAdminSessionExpired,
} from '#common/auth/admin-session-lifetime.policy';
import { PrismaService } from '#infra/database/index';
import { PASSWORD_ONLY_OWNER_FILTER } from '#common/auth/password-only-owner.filter';
import { ADMIN_SESSION_PURPOSE } from '#common/auth/admin-session-purpose.guard';
import { LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER } from '../policies/legacy-admin-membership.filter.js';
import { PERSISTED_ADMIN_MFA_FLOW } from '../policies/persisted-admin-session.policy.js';
import {
  assertPasswordOnlyCredentialOwner,
  lockActiveCredentialOwner,
} from './lock-active-credential-owner.js';

@Injectable()
export class PrismaSessionStore implements SessionStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
  ) {
    // Реєструємо власне сховище сесій у @nestjs/authentication.
    storage.registerSource({ sessions: this });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const session = await this.prisma.session.findUnique({
      where: {
        id,
        user: { deletedAt: null, status: 'ACTIVE', ...PASSWORD_ONLY_OWNER_FILTER },
      },
      select: authSessionSelect,
    });

    const record = session ? toSessionRecord(session) : undefined;
    if (!record || isAdminSessionExpired(record, Date.now())) return undefined;
    if (record.metadata?.purpose !== ADMIN_SESSION_PURPOSE) return record;

    // Re-read the exact Admin session with its current membership predicate,
    // not just a separate User check: revoke/regrant can delete the initial
    // session between reads. Ordinary sessions retain their original query.
    const current = await this.prisma.session.findFirst({
      where: {
        id,
        userId: record.userId,
        metadata: { path: ['purpose'], equals: ADMIN_SESSION_PURPOSE },
        user: {
          deletedAt: null,
          status: 'ACTIVE',
          AND: [PASSWORD_ONLY_OWNER_FILTER, LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER],
        },
      },
      select: authSessionSelect,
    });
    if (!current) return undefined;
    const checked = toSessionRecord(current);
    return isAdminSessionExpired(checked, Date.now()) ? undefined : checked;
  }

  async createSession(record: SessionRecord): Promise<void> {
    capAdminSessionExpiry(record);
    const data: Prisma.SessionUncheckedCreateInput = {
      id: record.id,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastActiveAt: record.lastActiveAt,
      ...(record.mfa !== undefined ? { mfa: record.mfa } : {}),
      ...(record.metadata !== undefined
        ? { metadata: record.metadata as Prisma.InputJsonValue }
        : {}),
    };

    await this.prisma.$transaction(async (tx) => {
      await lockActiveCredentialOwner(tx, record.userId);
      if (record.metadata?.purpose === ADMIN_SESSION_PURPOSE) {
        // The same User-first lock is used by membership lifecycle writers.
        // A denial cannot mint a legacy cookie after a concurrent revocation.
        const eligible = await tx.user.findUnique({
          where: { id: record.userId, ...LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER },
          select: { id: true },
        });
        if (!eligible) throw new UnauthorizedException('Invalid credentials');
      }
      await assertPasswordOnlyCredentialOwner(tx, record.userId);
      await tx.session.create({ data });
    });
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    await this.prisma.session.updateMany({
      where: {
        id,
        user: { deletedAt: null, status: 'ACTIVE', ...PASSWORD_ONLY_OWNER_FILTER },
        lastActiveAt: { lt: lastActiveAt },
      },
      data: { lastActiveAt },
    });
  }

  async deleteSession(id: string): Promise<boolean> {
    const result = await this.prisma.session.deleteMany({
      where: { id },
    });

    return result.count > 0;
  }

  /** Exact Admin-purpose deletion, including stale owners; one conditional write wins. */
  async discardAdminSession(id: string, userId: string): Promise<boolean> {
    if (
      typeof id !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(id) ||
      typeof userId !== 'string' ||
      !userId
    )
      return false;
    const deleted = await this.prisma.session.deleteMany({
      where: {
        id,
        userId,
        metadata: { path: ['purpose'], equals: ADMIN_SESSION_PURPOSE },
      },
    });
    return deleted.count === 1;
  }

  /** Discard the exact session ID derived from the dedicated Admin cookie. */
  async discardPersistedAdminSession(id: string): Promise<void> {
    if (typeof id !== 'string' || id.length !== 43 || /[^A-Za-z0-9_-]/.test(id)) return;

    await this.prisma.session.deleteMany({
      where: {
        id,
        mfa: { in: ['pending', 'verified'] },
        AND: [
          { metadata: { path: ['purpose'], equals: ADMIN_SESSION_PURPOSE } },
          { metadata: { path: ['adminMfaFlow'], equals: PERSISTED_ADMIN_MFA_FLOW } },
        ],
      },
    });
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const sessions = await this.prisma.session.findMany({
      where: {
        userId,
        user: { deletedAt: null, status: 'ACTIVE', ...PASSWORD_ONLY_OWNER_FILTER },
      },
      orderBy: { createdAt: 'desc' },
      select: authSessionSelect,
    });

    return sessions.map(toSessionRecord);
  }

  /** Remove one bounded, ordered batch without locking other sessions. */
  async deleteExpiredSessionsBatch(now: Date, batchSize: number): Promise<number> {
    return this.prisma.$executeRaw`
      WITH expired AS (
        SELECT "id"
        FROM "sessions"
        WHERE "expires_at" <= ${now}
        ORDER BY "expires_at", "id"
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM "sessions"
      WHERE "id" IN (SELECT "id" FROM expired)
    `;
  }

  async deleteExpiredSessions(now: Date): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { expiresAt: { lte: now } },
    });
  }

  /**
   * Revoke this user's admin-purpose sessions without revoking their ordinary
   * sessions or refresh tokens. Lock the same user row as createSession so
   * session issuance cannot slip between the scoped deletion and its commit.
   * A rotation that began earlier loses the old-token delete and discards its
   * new token; a new sign-in after this call is a separate authentication.
   */
  async revokeAdminSessionsForUser(userId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await lockActiveCredentialOwner(tx, userId);
      const revoked = await tx.session.deleteMany({
        where: {
          userId,
          metadata: { path: ['purpose'], equals: 'admin' },
        },
      });
      return revoked.count;
    });
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { userId },
    });
  }
}
