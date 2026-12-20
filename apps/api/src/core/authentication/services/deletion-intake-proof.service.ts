import { AuthenticationStorage, MfaService, type PasswordHasher } from '@nestjs/authentication';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import type { AppConfigService } from '#common/config/app-config.types';
import { createMfaEncryptionOptions } from '#common/config/mfa-keyring.config';
import { assertDeletionAttempt } from '#common/rate-limit/deletion-confirmation-quota';
import type { DistributedThrottlerStorage } from '#common/rate-limit/distributed-throttler.storage';
import type { PrismaService } from '#infra/database/index';
import type { PrismaMfaStore } from '../stores/prisma-mfa.store.js';

const maxAgeMs = 5 * 60_000;

// Server context only. Never derive these fields from the confirmation body.
export type DeletionPrincipal = Readonly<{
  userId: string;
  credentialId: string;
  realm: 'ordinary';
  purpose: 'deletion-intake';
}>;

type Confirmation = Readonly<{ password: string; totpCode: string }>;

export interface DeletionIntakeProof<Tx> {
  execute<T>(
    principal: DeletionPrincipal,
    confirmation: Confirmation,
    record: (tx: Tx, userId: string) => Promise<T>,
  ): Promise<T | null>;
}

// A future ordinary MFA adapter must lock and revalidate the exact credential
// after the owner lock, including expiry, revocation, assurance and realm.
type Authority = {
  resolve(
    tx: Prisma.TransactionClient,
    credentialId: string,
  ): Promise<Readonly<{
    userId: string;
    credentialId: string;
    realm: string;
    assurance: string;
    issuedAt: Date;
    expiresAt: Date;
  }> | null>;
};

class ConfirmationExpired extends Error {}

/** Internal command only. No default authority, DI registration or reusable token. */
export class DeletionIntakeProofService implements DeletionIntakeProof<Prisma.TransactionClient> {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: Pick<PrismaService, 'user'>,
    private readonly passwords: Pick<PasswordHasher, 'verify'>,
    private readonly factors: Pick<PrismaMfaStore, 'withLockedOwner'>,
    private readonly throttle: Pick<DistributedThrottlerStorage, 'increment'>,
    private readonly authority: Authority,
  ) {}

  private encryption() {
    try {
      const keyring = this.config.get('MFA_ENCRYPTION_KEYS');
      if (keyring) return createMfaEncryptionOptions(keyring, this.config.getOrThrow('JWT_SECRET'));
    } catch {
      // Keep key configuration details out of the caller's error.
    }
    throw new ServiceUnavailableException('Account confirmation unavailable');
  }

  async execute<T>(
    { userId, credentialId, realm, purpose }: DeletionPrincipal,
    { password, totpCode }: Confirmation,
    record: (tx: Prisma.TransactionClient, userId: string) => Promise<T>,
  ): Promise<T | null> {
    if (!userId || !credentialId || realm !== 'ordinary' || purpose !== 'deletion-intake')
      return null;
    if (
      typeof password !== 'string' ||
      !password.trim() ||
      typeof totpCode !== 'string' ||
      !/^[0-9]{6}$/.test(totpCode)
    )
      return null;

    const started = Date.now();
    await assertDeletionAttempt(this.throttle, userId);
    const encryption = this.encryption();
    const where = {
      id: userId,
      status: 'ACTIVE',
      deletedAt: null,
      mfaAuthenticator: { is: { confirmed: true } },
    } as const;
    const select = { passwordHash: true, authInvalidatedAt: true } as const;
    const initial = await this.database.user.findUnique({ where, select });
    if (!initial || !(await this.passwords.verify(password, initial.passwordHash))) return null;

    try {
      return await this.factors.withLockedOwner(userId, async (tx, store) => {
        const current = await tx.user.findUnique({ where, select });
        if (
          !current ||
          current.passwordHash !== initial.passwordHash ||
          current.authInvalidatedAt?.getTime() !== initial.authInvalidatedAt?.getTime()
        )
          return null;

        const credential = await this.authority.resolve(tx, credentialId);
        if (
          !credential ||
          credential.userId !== userId ||
          credential.credentialId !== credentialId ||
          credential.realm !== 'ordinary' ||
          credential.assurance !== 'totp' ||
          !(credential.issuedAt.getTime() <= started) ||
          (current.authInvalidatedAt && credential.issuedAt <= current.authInvalidatedAt)
        )
          return null;

        const deadline = Math.min(started + maxAgeMs, credential.expiresAt.getTime());
        const fresh = () => {
          const now = Date.now();
          return now >= started && now < deadline;
        };
        if (!fresh()) return null;

        const storage = new AuthenticationStorage();
        storage.registerSource({ mfa: store });
        const verifier = new MfaService(storage, { mfa: { encryption, issuer: 'OVRANTO' } });
        // Commit failed-attempt counters. A successful claim and the receipt
        // share the transaction and must both roll back on a late expiry.
        if (!(await verifier.verifyTotp(userId, totpCode))) return null;
        if (!fresh()) throw new ConfirmationExpired();
        const result = await record(tx, userId);
        if (!fresh()) throw new ConfirmationExpired();
        return result;
      });
    } catch (error: unknown) {
      if (error instanceof ConfirmationExpired) return null;
      throw error;
    }
  }
}
