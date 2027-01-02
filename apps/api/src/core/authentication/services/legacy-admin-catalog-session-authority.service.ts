import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '#prisma/client';
import { isAdminSessionExpired } from '#common/auth/admin-session-lifetime.policy';
import { toSessionRecord } from '../mappers/auth-session.mapper.js';
import { authSessionSelect } from '../selects/auth-session.select.js';
import { adminMfaSessionScope, readAdminMfaAssurance } from '../stores/admin-mfa-session-scope.js';

/** Legacy-compatible exact TOTP session recheck. Caller already holds the
 * current eligible User and membership locks in the SAME write transaction.
 * Hold the session row through the exercise mutation; logout, rotation and
 * revocation cannot commit between the recheck and the protected write. */
@Injectable()
export class LegacyAdminCatalogSessionAuthority {
  async assertForWrite(
    tx: Prisma.TransactionClient,
    actorId: string,
    sessionId: string,
  ): Promise<void> {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "sessions"
      WHERE "id" = ${sessionId} AND "user_id" = ${actorId}
      FOR SHARE
    `;
    const row =
      locked.length === 1
        ? await tx.session.findFirst({
            where: {
              ...adminMfaSessionScope(sessionId),
              userId: actorId,
              mfa: 'verified',
              user: {
                role: 'ADMIN',
                status: 'ACTIVE',
                deletedAt: null,
                mfaAuthenticator: { is: { confirmed: true } },
              },
            },
            select: { ...authSessionSelect, user: { select: { authInvalidatedAt: true } } },
          })
        : null;
    if (row) {
      const record = toSessionRecord(row);
      const fence = row.user.authInvalidatedAt;
      if (
        readAdminMfaAssurance(record) === 'totp' &&
        !isAdminSessionExpired(record, Date.now()) &&
        (!fence || record.createdAt > fence)
      )
        return;
    }
    throw new ForbiddenException('Administrative MFA session required');
  }
}
