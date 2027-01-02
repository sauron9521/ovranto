import {
  AuthenticationStorage,
  MfaService,
  type MfaStore,
  type PasswordHasher,
} from '@nestjs/authentication';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import {
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '#common/rbac/admin-permissions';
import type { PrismaService } from '#infra/database/index';
import { adminStepUpProofSchema, adminStepUpTargetSchema } from '../dto/auth.schemas.js';
import type { PrismaMfaStore } from '../stores/prisma-mfa.store.js';
import {
  AUTH_ACCOUNT_THROTTLE_POLICIES,
  type AuthAccountThrottleService,
} from './auth-account-throttle.service.js';
import type { PersistedAdminSessionAuthorityService } from './persisted-admin-session-authority.service.js';

export type AdminPrincipal = Readonly<{ userId: string; sessionId: string }>;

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
    private readonly factors: Pick<PrismaMfaStore, 'withLockedOwner' | 'withLockedOwnerAndTarget'>,
    private readonly throttle: Pick<AuthAccountThrottleService, 'assertAllowed'>,
  ) {}

  async execute<T>(
    actor: AdminPrincipal,
    required: readonly AdminPermission[],
    input: unknown,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal) => Promise<T>,
  ): Promise<T | null> {
    return this.executeWithLocks(actor, required, input, command);
  }

  /**
   * Internal cross-account variant. A trusted browser admission must have
   * resolved the operator and checked the command's required permissions.
   * The caller validates the entire command before invoking this method and
   * must execute it against the supplied canonical target, not a second ID.
   * The target's business authorization remains the command's responsibility.
   */
  async executeForTarget<T>(
    actor: AdminPrincipal,
    required: readonly AdminPermission[],
    targetInput: unknown,
    input: unknown,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal, targetId: string) => Promise<T>,
  ): Promise<T | null> {
    const target = adminStepUpTargetSchema.safeParse(targetInput);
    if (!target.success || !actor.userId || target.data === actor.userId.toLowerCase()) return null;
    return this.executeWithLocks(
      actor,
      required,
      input,
      (tx, resolved) => command(tx, resolved, target.data),
      target.data,
    );
  }

  private async executeWithLocks<T>(
    { userId, sessionId }: AdminPrincipal,
    required: readonly AdminPermission[],
    input: unknown,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal) => Promise<T>,
    targetId?: string,
  ): Promise<T | null> {
    const permissions = parseAdminPermissionRequirement(required);
    const proof = adminStepUpProofSchema.safeParse(input);
    if (!userId || !sessionId || !permissions || !proof.success) return null;

    const { password, code } = proof.data;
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
      const work = async (tx: Prisma.TransactionClient, store: MfaStore): Promise<T | null> => {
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
      };
      // Both user locks precede membership/session/factor locks. The normal
      // owner-only path retains its original lock order and behavior.
      return await (targetId
        ? this.factors.withLockedOwnerAndTarget(userId, targetId, work)
        : this.factors.withLockedOwner(userId, work));
    } catch (error: unknown) {
      if (error instanceof StepUpAuthorityLost) return null;
      throw error;
    }
  }
}
