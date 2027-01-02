import { createHash } from 'node:crypto';

import {
  AuthenticationEvents,
  AuthenticationStorage,
  MfaService,
  PasswordHasher,
  SessionService,
  type IssuedSession,
  type MfaStore,
} from '@nestjs/authentication';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Prisma } from '#prisma/client';
import { isAdminSessionExpired } from '#common/auth/admin-session-lifetime.policy';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import { PrismaService } from '#infra/database/index';
import { LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER } from '../policies/legacy-admin-membership.filter.js';
import { toSessionRecord } from '../mappers/auth-session.mapper.js';
import { recordMfaSecurityEvent } from './record-mfa-security-event.js';
import { authSessionSelect } from '../selects/auth-session.select.js';
import {
  ADMIN_MFA_PENDING_TTL_MS,
  AdminMfaTransactionSessionStore,
} from '../stores/admin-mfa-transaction-session.store.js';
import {
  ADMIN_MFA_METADATA,
  adminMfaSessionScope,
  readAdminMfaAssurance,
  type AdminMfaIssuance,
} from '../stores/admin-mfa-session-scope.js';
import { PrismaMfaStore } from '../stores/prisma-mfa.store.js';
import {
  AUTH_ACCOUNT_THROTTLE_POLICIES,
  AuthAccountThrottleService,
} from './auth-account-throttle.service.js';

type ChallengeProof = { code?: string; recoveryCode?: string };

function readEnrolledAdmin(db: Prisma.TransactionClient, userId: string) {
  return db.user.findUnique({
    where: {
      id: userId,
      role: 'ADMIN',
      status: 'ACTIVE',
      deletedAt: null,
      ...LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER,
      mfaAuthenticator: { is: { confirmed: true } },
    },
    select: { passwordHash: true, authInvalidatedAt: true },
  });
}

function validProof({ code, recoveryCode }: ChallengeProof): boolean {
  return (
    (code === undefined &&
      typeof recoveryCode === 'string' &&
      /^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/.test(recoveryCode)) ||
    (recoveryCode === undefined && typeof code === 'string' && /^\d{6}$/.test(code))
  );
}

/**
 * Scoped challenge orchestration; no global session-store exception.
 * The browser adapter must authenticate
 * the Admin origin, use the exact Admin cookie realm and prevent disclosure
 * of raw tokens. No client-supplied principal can complete a challenge.
 */
@Injectable()
export class AdminMfaChallengeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly factors: PrismaMfaStore,
    private readonly passwords: PasswordHasher,
    private readonly throttle: AuthAccountThrottleService,
    @Inject(ConfigService) private readonly config: AppConfigService,
  ) {}

  private encryption() {
    const keyring = this.config.get('MFA_ENCRYPTION_KEYS');
    if (!keyring) throw new ServiceUnavailableException('Administrative MFA unavailable');
    return createMfaEncryptionOptions(keyring, this.config.getOrThrow('JWT_SECRET'));
  }

  private sessions(
    tx: Prisma.TransactionClient,
    userId: string,
    issuance: AdminMfaIssuance,
    mfaStore: MfaStore,
  ) {
    const storage = new AuthenticationStorage();
    storage.registerSource({
      mfa: mfaStore,
      sessions: new AdminMfaTransactionSessionStore(tx, userId, issuance),
    });
    const appUrl = this.config.get('ADMIN_APP_URL') ?? this.config.getOrThrow('APP_URL');
    const origin = new URL(appUrl).origin;
    return {
      storage,
      sessions: new SessionService(
        storage,
        {
          mfa: { pendingTtl: '5m' },
          session: {
            cookieName: '__Host-admin-sid',
            absoluteTtl: '8h',
            idleTtl: '15m',
            trustedOrigins: [origin],
          },
        },
        new AuthenticationEvents(),
      ),
    };
  }

  async hasConfirmedFactor(userId: string): Promise<boolean> {
    const factor = await this.prisma.mfaAuthenticator.findUnique({
      where: { userId },
      select: { confirmed: true },
    });
    return factor?.confirmed === true;
  }

  async begin(
    userId: string,
    password: string,
    replacingId?: string,
  ): Promise<IssuedSession | null> {
    this.encryption();
    const initial = await readEnrolledAdmin(this.prisma, userId);
    if (!initial) return null;
    await this.throttle.assertAllowed(userId, AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaSignIn);
    if (!(await this.passwords.verify(password, initial.passwordHash))) return null;

    return this.factors.withLockedOwner(userId, async (tx, store) => {
      const current = await readEnrolledAdmin(tx, userId);
      if (
        !current ||
        current.passwordHash !== initial.passwordHash ||
        current.authInvalidatedAt?.getTime() !== initial.authInvalidatedAt?.getTime()
      ) {
        return null;
      }
      const { sessions } = this.sessions(tx, userId, { state: 'pending' }, store);
      const issued = await sessions.create(userId, {
        mfa: 'pending',
        metadata: ADMIN_MFA_METADATA,
      });
      if (replacingId) {
        await tx.session.deleteMany({ where: { ...adminMfaSessionScope(replacingId), userId } });
      }
      return issued;
    });
  }

  async complete(token: string, proof: ChallengeProof): Promise<IssuedSession | null> {
    const encryption = this.encryption();
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || !validProof(proof)) {
      return null;
    }
    // Match the existing library's SHA-256 base64url session ID contract.
    const id = createHash('sha256').update(token).digest('base64url');
    // Use an independent filtered read rather than findUnique's automatic
    // batching: simultaneous challenges must resolve their own exact cookie.
    const initial = await this.prisma.session.findFirst({
      where: { ...adminMfaSessionScope(id), mfa: 'pending' },
      select: { userId: true },
    });
    if (!initial) return null;
    const { userId } = initial;
    await this.throttle.assertAllowed(userId, AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaChallenge);

    return this.factors.withLockedOwner(userId, async (tx, store) => {
      // Owner first, then exact session: logout cannot race proof/rotation.
      await tx.$queryRaw`
        SELECT "id" FROM "sessions"
        WHERE "id" = ${id} AND "user_id" = ${userId}
        FOR UPDATE
      `;
      const user = await readEnrolledAdmin(tx, userId);
      const row = await tx.session.findFirst({
        where: { ...adminMfaSessionScope(id), userId, mfa: 'pending' },
        select: authSessionSelect,
      });
      if (!user || !row) return null;
      const record = toSessionRecord(row);
      const pendingDeadline = record.createdAt.getTime() + ADMIN_MFA_PENDING_TTL_MS;
      if (
        readAdminMfaAssurance(record) !== 'password' ||
        isAdminSessionExpired(record, Date.now()) ||
        Date.now() >= pendingDeadline ||
        (user.authInvalidatedAt && record.createdAt <= user.authInvalidatedAt)
      ) {
        return null;
      }

      const method = proof.recoveryCode !== undefined ? 'recovery' : 'totp';
      const storage = new AuthenticationStorage();
      storage.registerSource({ mfa: store });
      const mfa = new MfaService(storage, { mfa: { encryption, issuer: 'OVRANTO' } });
      const verified =
        proof.recoveryCode !== undefined
          ? await mfa.verifyRecoveryCode(userId, proof.recoveryCode)
          : await mfa.verifyTotp(userId, proof.code!);
      // Commit durable failure accounting rather than rolling it back.
      if (!verified) return null;
      if (Date.now() >= pendingDeadline || isAdminSessionExpired(record, Date.now())) {
        throw new Error('Administrative MFA challenge expired during verification');
      }

      const fence = new Date();
      const issuance: AdminMfaIssuance =
        method === 'recovery'
          ? { state: 'verified', method, fence }
          : { state: 'verified', method };
      const { sessions } = this.sessions(tx, userId, issuance, store);
      const rotated = await sessions.rotate(record, { mfa: 'verified' });
      if (
        !rotated ||
        rotated.session.createdAt.getTime() !== record.createdAt.getTime() ||
        rotated.session.id === id ||
        readAdminMfaAssurance(rotated.session) !== method
      ) {
        throw new Error('Administrative MFA session rotation failed');
      }
      if (method === 'recovery') {
        // The sole exception to the new fence is this restricted grant.
        // The owner lock serializes all other issuance and revocation.
        await tx.user.update({ where: { id: userId }, data: { authInvalidatedAt: fence } });
        await tx.session.deleteMany({
          where: { userId, id: { not: rotated.session.id } },
        });
        await tx.refreshTokenFamily.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: fence },
        });
        await tx.refreshToken.updateMany({
          where: { userId, revoked: false },
          data: { revoked: true },
        });
      }
      if (method === 'recovery') {
        await recordMfaSecurityEvent(tx, userId, 'ADMIN_RECOVERY_CHALLENGE_VERIFIED');
      } else {
        await tx.mfaLifecycleAudit.create({
          data: { userId, action: 'ADMIN_TOTP_CHALLENGE_VERIFIED' },
        });
      }
      // Recovery consumption, replay claim, rotation and audit commit together.
      return rotated;
    });
  }
}
