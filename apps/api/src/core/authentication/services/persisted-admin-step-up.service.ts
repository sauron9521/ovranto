import { AuthenticationStorage, MfaService } from '@nestjs/authentication';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import {
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '#common/rbac/admin-permissions';
import type { PrismaMfaStore } from '../stores/prisma-mfa.store.js';
import {
  AUTH_ACCOUNT_THROTTLE_POLICIES,
  type AuthAccountThrottleService,
} from './auth-account-throttle.service.js';
import type { PersistedAdminSessionAuthorityService } from './persisted-admin-session-authority.service.js';

type AdminPrincipal = Readonly<{ userId: string; sessionId: string }>;

/**
 * Internal step-up for one command. The caller must resolve the principal
 * from a trusted Admin request and must use the supplied transaction for
 * its database work. Commands that modify the operator session need a
 * separate session write-lock path.
 */
export class PersistedAdminStepUpService {
  constructor(
    private readonly config: AppConfigService,
    private readonly authority: Pick<PersistedAdminSessionAuthorityService, 'permits'>,
    private readonly factors: Pick<PrismaMfaStore, 'withLockedOwner'>,
    private readonly throttle: Pick<AuthAccountThrottleService, 'assertAllowed'>,
  ) {}

  async execute<T>(
    { userId, sessionId }: AdminPrincipal,
    required: readonly AdminPermission[],
    code: string,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal) => Promise<T>,
  ): Promise<T | null> {
    const permissions = parseAdminPermissionRequirement(required);
    if (
      !userId ||
      !sessionId ||
      !permissions ||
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

    return this.factors.withLockedOwner(userId, async (tx, store) => {
      if (!(await this.authority.permits(tx, actor, permissions))) return null;

      const storage = new AuthenticationStorage();
      storage.registerSource({ mfa: store });
      const mfa = new MfaService(storage, { mfa: { encryption, issuer: 'OVRANTO' } });
      // A failed proof returns inside the transaction so failure accounting commits.
      if (!(await mfa.verifyTotp(userId, code))) return null;
      // The session can expire while proof is being verified, even under locks.
      if (!(await this.authority.permits(tx, actor, permissions))) return null;

      return command(tx, actor);
    });
  }
}
