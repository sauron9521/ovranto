import type { Prisma } from '#prisma/client';
import type { AccountCapabilities } from '../policies/account-capabilities.policy.js';

/**
 * Only the locked capability reads are exposed here. The connection lifecycle exclusions
 * reject a root client at the type boundary; the caller still owns
 * the interactive transaction and must pass its actual transaction client.
 */
export type AccountCapabilityTransaction = Pick<Prisma.TransactionClient, '$queryRaw'> & {
  readonly trainerProfile: Pick<Prisma.TransactionClient['trainerProfile'], 'findUnique'>;
  readonly $connect?: never;
  readonly $disconnect?: never;
};

/** Read-only capability projection inside a caller-owned consistent snapshot. */
export type AccountCapabilityReadTransaction = {
  readonly user: Pick<Prisma.TransactionClient['user'], 'findUnique'>;
  readonly $connect?: never;
  readonly $disconnect?: never;
};

/**
 * Current ordinary/legacy capability projection, not session authentication
 * or persisted staff permission authority. The admin boolean is the legacy
 * exclusive role marker; membership changes must not alter this projection.
 * Read and locked write checks use the same policy. Write checks must reuse
 * the caller's transaction; missing/ineligible/contested snapshots deny.
 */
export interface AccountCapabilitiesReader {
  getAccountCapabilities(
    userId: string,
    tx?: AccountCapabilityReadTransaction,
  ): Promise<AccountCapabilities>;
  getAccountCapabilitiesForWrite(
    tx: AccountCapabilityTransaction,
    userId: string,
    lockMode?: 'skip-locked',
  ): Promise<AccountCapabilities>;
}

/** Extended read contract for callers that must treat a missing account as denied. */
export interface AccountCapabilityChecks extends AccountCapabilitiesReader {
  hasTrainerCapability(userId: string): Promise<boolean>;
}

/** Checks trainer approval while holding the caller's transaction locks. */
export interface TrainerCapabilityWriteCheck {
  assertTrainerCapabilityForWrite(tx: AccountCapabilityTransaction, userId: string): Promise<void>;
}

export const ACCOUNT_CAPABILITIES_READER = Symbol('ACCOUNT_CAPABILITIES_READER');
