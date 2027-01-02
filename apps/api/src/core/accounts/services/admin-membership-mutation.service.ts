import {
  adminMembershipMutationCommandSchema,
  mutateAdminMembershipWithinTransaction,
} from '../repositories/admin-membership-mutation.js';

export { adminMembershipMutationCommandSchema };

export type AdminMembershipMutationResult = Readonly<{
  role: 'SUPER_ADMIN' | 'ADMIN' | 'MODERATOR';
  status: 'ACTIVE' | 'REVOKED';
  auditId: string;
}>;

/**
 * Narrow Accounts-owned adapter for the dormant trusted browser step-up
 * composition. Not registered as an application provider or HTTP handler.
 * Only the enclosing proof transaction may call this method; do not catch
 * errors here or pass a root Prisma client in place of that transaction.
 */
export class AdminMembershipMutationService {
  constructor(private readonly config: { get(key: 'SUPERADMIN_USER_IDS'): unknown }) {}

  async mutateWithinTransaction(
    tx: Parameters<typeof mutateAdminMembershipWithinTransaction>[0],
    actorId: string,
    targetId: string,
    input: unknown,
  ): Promise<AdminMembershipMutationResult> {
    return mutateAdminMembershipWithinTransaction(
      tx,
      actorId,
      targetId,
      input,
      this.config.get('SUPERADMIN_USER_IDS'),
    );
  }
}
