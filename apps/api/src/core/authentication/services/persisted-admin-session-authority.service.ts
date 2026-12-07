import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '#prisma/client';
import { ADMIN_SESSION_ACTIVITY_WRITE_INTERVAL_MS } from '#common/auth/admin-session-lifetime.policy';
import { ADMIN_SESSION_PURPOSE } from '#common/auth/admin-session-purpose.guard';
import {
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '#common/rbac/admin-permissions';
import { ADMIN_MEMBERSHIP_READER, type AdminMembershipReader } from '#core/accounts/public-api';
import { PrismaService } from '#infra/database/index';
import { authSessionSelect } from '../selects/auth-session.select.js';
import { toSessionRecord } from '../mappers/auth-session.mapper.js';
import {
  permitsPersistedAdminSession,
  PERSISTED_ADMIN_MFA_FLOW,
} from '../policies/persisted-admin-session.policy.js';
import { tryLockActiveCredentialOwner } from '../stores/lock-active-credential-owner.js';

type AdminPrincipal = { userId: string; sessionId: string };

const persistedAdminRealm = {
  AND: [
    { metadata: { path: ['purpose'], equals: ADMIN_SESSION_PURPOSE } },
    { metadata: { path: ['adminMfaFlow'], equals: PERSISTED_ADMIN_MFA_FLOW } },
  ],
} satisfies Prisma.SessionWhereInput;

/**
 * Dormant persisted Admin authorization boundary. No HTTP caller, session
 * issuance, cookie handling or mode switch. Only an authenticated dedicated
 * Admin cookie provider may supply its server-derived exact session ID.
 * The caller owns the transaction through the protected operation.
 */
@Injectable()
export class PersistedAdminSessionAuthorityService {
  constructor(
    @Inject(ADMIN_MEMBERSHIP_READER) private readonly memberships: AdminMembershipReader,
    private readonly prisma: PrismaService,
  ) {}

  /** The session ID is derived by the dedicated browser cookie boundary. */
  async resolve(
    tx: Prisma.TransactionClient,
    sessionId: string,
    required: readonly AdminPermission[],
    lockMode?: 'skip-locked',
  ): Promise<AdminPrincipal | null> {
    const permissions = parseAdminPermissionRequirement(required);
    if (!permissions) return null;
    const principal = await this.findVerifiedPrincipal(tx, sessionId);
    if (!principal) return null;
    const checked = await this.readAuthorizedSession(tx, principal, permissions, 'read', lockMode);
    return checked ? principal : null;
  }

  /** Run in a dedicated transaction so the session lock is taken for writing up front. */
  async recordActivity(tx: Prisma.TransactionClient, sessionId: string): Promise<boolean> {
    const principal = await this.findVerifiedPrincipal(tx, sessionId);
    if (!principal) return false;
    const checked = await this.readAuthorizedSession(
      tx,
      principal,
      ['admin.console.read'],
      'write',
    );
    if (!checked) return false;
    const { session, now } = checked;
    if (now - session.lastActiveAt.getTime() >= ADMIN_SESSION_ACTIVITY_WRITE_INTERVAL_MS) {
      await tx.session.update({
        where: { id: sessionId, userId: principal.userId },
        data: { lastActiveAt: new Date(now) },
      });
    }
    return true;
  }

  /** Authenticate and revoke the owner’s persisted Admin sessions in one transaction. */
  async revokeAll(sessionId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const principal = await this.findVerifiedPrincipal(tx, sessionId);
      if (!principal || !(await tryLockActiveCredentialOwner(tx, principal.userId))) return false;

      const checked = await this.readAuthorizedSession(
        tx,
        principal,
        ['admin.console.read'],
        'write',
      );
      if (!checked) return false;

      await tx.session.deleteMany({ where: { userId: principal.userId, ...persistedAdminRealm } });
      return true;
    });
  }

  private async findVerifiedPrincipal(
    tx: Prisma.TransactionClient,
    sessionId: string,
  ): Promise<AdminPrincipal | null> {
    if (typeof sessionId !== 'string' || !sessionId) return null;

    // Discover the owner without locking here. The permission check re-reads the
    // same session after taking the owner and membership locks in order.
    const session = await tx.session.findUnique({
      where: {
        id: sessionId,
        mfa: 'verified',
        ...persistedAdminRealm,
      },
      select: { userId: true },
    });
    return session ? { userId: session.userId, sessionId } : null;
  }

  async permits(
    tx: Prisma.TransactionClient,
    principal: AdminPrincipal,
    required: readonly AdminPermission[],
    lockMode?: 'skip-locked',
  ): Promise<boolean> {
    const permissions = parseAdminPermissionRequirement(required);
    const { userId, sessionId } = principal;
    if (
      !permissions ||
      typeof userId !== 'string' ||
      !userId ||
      typeof sessionId !== 'string' ||
      !sessionId
    )
      return false;
    return (
      (await this.readAuthorizedSession(tx, principal, permissions, 'read', lockMode)) !== null
    );
  }

  private async readAuthorizedSession(
    tx: Prisma.TransactionClient,
    { userId, sessionId }: AdminPrincipal,
    permissions: readonly AdminPermission[],
    operation: 'read' | 'write',
    lockMode?: 'skip-locked',
  ) {
    // Acquire owner and membership locks first. Writes take the required
    // session lock directly so concurrent renewals avoid lock upgrades.
    const authority = await this.memberships.readSessionAuthorityForWrite(tx, userId, lockMode);
    if (!authority) return null;
    const lock = operation === 'write' ? Prisma.sql`FOR NO KEY UPDATE` : Prisma.sql`FOR SHARE`;
    const skip = lockMode === 'skip-locked' ? Prisma.sql`SKIP LOCKED` : Prisma.empty;
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "sessions"
      WHERE "id" = ${sessionId} AND "user_id" = ${userId}
      ${lock} ${skip}
    `;
    if (locked.length !== 1) return null;
    const row = await tx.session.findFirst({
      where: { id: sessionId, userId, user: { mfaAuthenticator: { is: { confirmed: true } } } },
      select: authSessionSelect,
    });
    if (!row) return null;
    const session = toSessionRecord(row);
    const now = Date.now();
    return permitsPersistedAdminSession(session, userId, authority, permissions, now)
      ? { session, now }
      : null;
  }
}
