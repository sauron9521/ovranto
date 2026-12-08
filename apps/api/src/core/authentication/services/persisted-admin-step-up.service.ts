import { AuthenticationStorage, MfaService, type PasswordHasher } from '@nestjs/authentication';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import {
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '#common/rbac/admin-permissions';
import type { PrismaService } from '#infra/database/index';
import { signInSchema } from '../dto/auth.schemas.js';
import type { PrismaMfaStore } from '../stores/prisma-mfa.store.js';
import {
  AUTH_ACCOUNT_THROTTLE_POLICIES,
  type AuthAccountThrottleService,
} from './auth-account-throttle.service.js';
import type { PersistedAdminSessionAuthorityService } from './persisted-admin-session-authority.service.js';

export type AdminPrincipal = Readonly<{ userId: string; sessionId: string }>;
export type StepUpProof = Readonly<{ password: string; code: string }>;

class StepUpAuthorityLost extends Error {}

/**
 * Internal step-up for one command. The caller must resolve the principal
 * from a trusted Admin request and must use the supplied transaction for
 * its database work. Commands that modify the operator session need a
 * separate session write-lock path.
 */
export class PersistedAdminStepUpService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: Pick<PrismaService, 'user'>,
    private readonly passwords: Pick<PasswordHasher, 'verify'>,
    private readonly authority: Pick<PersistedAdminSessionAuthorityService, 'permits'>,
    private readonly factors: Pick<PrismaMfaStore, 'withLockedOwner'>,
    private readonly throttle: Pick<AuthAccountThrottleService, 'assertAllowed'>,
  ) {}

  async execute<T>(
    { userId, sessionId }: AdminPrincipal,
    required: readonly AdminPermission[],
    { password, code }: StepUpProof,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal) => Promise<T>,
  ): Promise<T | null> {
    const permissions = parseAdminPermissionRequirement(required);
    if (
      !userId ||
      !sessionId ||
      !permissions ||
      !signInSchema.shape.password.safeParse(password).success ||
      typeof code !== 'string' ||
      !/^\d{6}$/.test(code)
    ) {
      return null;
    }

    const keyring = this.config.get('MFA_ENCRYPTION_KEYS');
    if (!keyring) throw new ServiceUnavailableException('Administrative step-up unavailable');
    const encryption = createMfaEncryptionOptions(keyring, this.config.getOrThrow('JWT_SECRET'));
    const actor = { userId, sessionId };
    await this.throttle.assertAllowed(userId, AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaStepUp);

    const where = { id: userId, status: 'ACTIVE', deletedAt: null } as const;
    const select = { passwordHash: true } as const;
    const initial = await this.database.user.findUnique({ where, select });
    // Password hashing stays outside the transaction. Recheck the same
    // credential under the owner lock before consuming the TOTP proof.
    if (!initial || !(await this.passwords.verify(password, initial.passwordHash))) return null;

    try {
      return await this.factors.withLockedOwner(userId, async (tx, store) => {
        if (!(await this.authority.permits(tx, actor, permissions))) return null;
        const current = await tx.user.findUnique({ where, select });
        if (current?.passwordHash !== initial.passwordHash) return null;

        const storage = new AuthenticationStorage();
        storage.registerSource({ mfa: store });
        const mfa = new MfaService(storage, { mfa: { encryption, issuer: 'OVRANTO' } });
        // A failed proof returns inside the transaction so failure accounting commits.
        if (!(await mfa.verifyTotp(userId, code))) return null;
        // Roll back the successful claim if authority expired during verification.
        if (!(await this.authority.permits(tx, actor, permissions))) {
          throw new StepUpAuthorityLost('Administrative authority lost during step-up');
        }

        return command(tx, actor);
      });
    } catch (error: unknown) {
      if (error instanceof StepUpAuthorityLost) return null;
      throw error;
    }
  }
}
