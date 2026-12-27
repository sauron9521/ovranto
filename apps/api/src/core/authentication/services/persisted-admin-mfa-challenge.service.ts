import { createHash, randomBytes } from 'node:crypto';
import {
  AuthenticationStorage,
  MfaService,
  type PasswordHasher,
  type SessionRecord,
} from '@nestjs/authentication';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import {
  ADMIN_MFA_PENDING_TTL_MS,
  ADMIN_SESSION_ABSOLUTE_TTL_MS,
} from '#common/auth/admin-session-lifetime.policy';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import { hasPersistedAdminPermissions } from '#common/rbac/admin-permissions';
import type { AdminMembershipReader } from '#core/accounts/public-api';
import type { PrismaService } from '#infra/database/index';
import { toSessionRecord } from '../mappers/auth-session.mapper.js';
import {
  PERSISTED_ADMIN_MFA_FLOW,
  permitsPersistedAdminPendingChallenge,
} from '../policies/persisted-admin-session.policy.js';
import { authSessionSelect } from '../selects/auth-session.select.js';
import { PersistedAdminChallengeSessionStore } from '../stores/persisted-admin-challenge-session.store.js';
import { persistedAdminPendingScope } from '../stores/persisted-admin-pending-scope.js';
import type { PrismaMfaStore } from '../stores/prisma-mfa.store.js';
import {
  AUTH_ACCOUNT_THROTTLE_POLICIES,
  type AuthAccountThrottleService,
} from './auth-account-throttle.service.js';

class PersistedAdminChallengeExpired extends Error {}

function readEnrolledOwner(db: Prisma.TransactionClient, userId: string) {
  return db.user.findUnique({
    where: {
      id: userId,
      status: 'ACTIVE',
      deletedAt: null,
      mfaAuthenticator: { is: { confirmed: true } },
    },
    select: { passwordHash: true, authInvalidatedAt: true },
  });
}

function tokenId(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, id: tokenId(token) };
}

/**
 * Dormant membership-v2 proof orchestration. Not registered with the module,
 * not an HTTP endpoint and not a cookie issuer. A future adapter must enforce
 * the Admin origin, dedicated cookie realm and safe token handling.
 */
export class PersistedAdminMfaChallengeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly memberships: AdminMembershipReader,
    private readonly factors: PrismaMfaStore,
    private readonly passwords: PasswordHasher,
    private readonly throttle: AuthAccountThrottleService,
    private readonly config: AppConfigService,
  ) {}

  private encryption() {
    const keyring = this.config.get('MFA_ENCRYPTION_KEYS');
    if (!keyring) throw new ServiceUnavailableException('Administrative MFA unavailable');
    return createMfaEncryptionOptions(keyring, this.config.getOrThrow('JWT_SECRET'));
  }

  async begin(userId: string | undefined, password: string) {
    this.encryption();
    const initial = userId ? await readEnrolledOwner(this.prisma, userId) : null;
    if (!userId || !initial) {
      await this.passwords.verify(password, undefined);
      return null;
    }
    await this.throttle.assertAllowed(userId, AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaSignIn);
    if (!(await this.passwords.verify(password, initial.passwordHash))) return null;

    return this.factors.withLockedOwner(userId, async (tx) => {
      const authority = await this.memberships.readSessionAuthorityForWrite(tx, userId);
      if (
        !authority ||
        !hasPersistedAdminPermissions(authority.staffRole, ['admin.console.read'])
      ) {
        return null;
      }
      const current = await readEnrolledOwner(tx, userId);
      if (
        !current ||
        current.passwordHash !== initial.passwordHash ||
        current.authInvalidatedAt?.getTime() !== initial.authInvalidatedAt?.getTime() ||
        current.authInvalidatedAt?.getTime() !== authority.authInvalidatedAt?.getTime()
      ) {
        return null;
      }
      const { token, id } = newToken();
      const now = new Date();
      const candidate: SessionRecord = {
        id,
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + ADMIN_MFA_PENDING_TTL_MS),
        mfa: 'pending',
      };
      const writer = new PersistedAdminChallengeSessionStore(tx, userId, authority);
      return { token, session: await writer.createPending(candidate) };
    });
  }

  async complete(token: string, code: string) {
    const encryption = this.encryption();
    if (
      typeof token !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      typeof code !== 'string' ||
      !/^\d{6}$/.test(code)
    ) {
      return null;
    }
    const id = tokenId(token);
    const initial = await this.prisma.session.findFirst({
      where: {
        id,
        mfa: 'pending',
        AND: [
          { metadata: { path: ['purpose'], equals: 'admin' } },
          { metadata: { path: ['adminMfaFlow'], equals: PERSISTED_ADMIN_MFA_FLOW } },
        ],
      },
      select: { userId: true },
    });
    if (!initial) return null;
    const { userId } = initial;
    await this.throttle.assertAllowed(userId, AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaChallenge);

    const completion = this.factors.withLockedOwner(userId, async (tx, store) => {
      const authority = await this.memberships.readSessionAuthorityForWrite(tx, userId);
      if (!authority) return null;
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "sessions"
        WHERE "id" = ${id} AND "user_id" = ${userId}
        FOR UPDATE
      `;
      if (locked.length !== 1) return null;
      const current = await readEnrolledOwner(tx, userId);
      const row = await tx.session.findFirst({
        where: persistedAdminPendingScope(id, userId, authority.sessionEpoch),
        select: authSessionSelect,
      });
      if (!current || !row) return null;
      const pending = toSessionRecord(row);
      if (
        !permitsPersistedAdminPendingChallenge(
          pending,
          { userId, sessionId: id },
          authority,
          Date.now(),
        )
      ) {
        return null;
      }

      const storage = new AuthenticationStorage();
      storage.registerSource({ mfa: store });
      const mfa = new MfaService(storage, { mfa: { encryption, issuer: 'OVRANTO' } });
      // Failed proof accounting commits; successful step claim and session
      // replacement must commit together, or both roll back.
      if (!(await mfa.verifyTotp(userId, code))) return null;
      const next = newToken();
      const candidate: SessionRecord = {
        id: next.id,
        userId,
        createdAt: pending.createdAt,
        lastActiveAt: new Date(),
        expiresAt: new Date(pending.createdAt.getTime() + ADMIN_SESSION_ABSOLUTE_TTL_MS),
        mfa: 'verified',
      };
      const writer = new PersistedAdminChallengeSessionStore(tx, userId, authority);
      const session = await writer.rotateAfterTotp(id, candidate);
      if (!session) {
        // The writer rechecks the pending deadline after proof. Throw inside
        // the transaction to roll back the successful TOTP claim, then map
        // only the expected lost eligibility to a generic denial outside it.
        if (
          !permitsPersistedAdminPendingChallenge(
            pending,
            { userId, sessionId: id },
            authority,
            Date.now(),
          )
        ) {
          throw new PersistedAdminChallengeExpired();
        }
        throw new Error('Persisted Admin challenge rotation failed');
      }
      await tx.mfaLifecycleAudit.create({
        data: { userId, action: 'ADMIN_TOTP_CHALLENGE_VERIFIED' },
      });
      return { token: next.token, session };
    });
    return completion.catch((error: unknown) => {
      if (error instanceof PersistedAdminChallengeExpired) return null;
      throw error;
    });
  }
}
