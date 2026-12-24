import { Injectable } from '@nestjs/common';
import { Prisma, type AdminStaffRole, type Role } from '#prisma/client';
import { PrismaService } from '#infra/database/index';
import type {
  AdminMembershipSessionAuthority,
  AdminMembershipTransaction,
} from '../types/admin-membership-reader.contract.js';
import type { StaffMembershipSnapshot } from '../policies/admin-membership-shadow.policy.js';

@Injectable()
export class AdminMembershipRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** One statement: account eligibility and membership come from the same snapshot. */
  async findCurrentSnapshot(userId: string): Promise<StaffMembershipSnapshot | null> {
    const rows = await this.prisma.$queryRaw<StaffMembershipSnapshot[]>`
      SELECT u."role" AS "legacyRole", m."role" AS "staffRole"
      FROM "users" u
      LEFT JOIN "admin_memberships" m ON m."user_id" = u."id" AND m."status" = 'ACTIVE'
      WHERE u."id" = ${userId} AND u."status" = 'ACTIVE' AND u."deleted_at" IS NULL
    `;
    return rows.length === 1 ? rows[0]! : null;
  }

  /**
   * User then membership, both shared locks retained through the caller's tx.
   * All membership mutation paths must respect this order. Resource-first
   * callers use skip-locked and fail closed rather than wait in reverse order.
   * A missing/skipped membership is always denial; no fallback on absence.
   */
  async findCurrentRoleForWrite(
    tx: AdminMembershipTransaction,
    userId: string,
    lockMode?: 'skip-locked',
  ): Promise<AdminStaffRole | null> {
    return (await this.findSessionAuthorityForWrite(tx, userId, lockMode))?.staffRole ?? null;
  }

  async findSessionAuthorityForWrite(
    tx: AdminMembershipTransaction,
    userId: string,
    lockMode?: 'skip-locked',
  ): Promise<AdminMembershipSessionAuthority | null> {
    const skip = lockMode === 'skip-locked' ? Prisma.sql`SKIP LOCKED` : Prisma.empty;
    const accounts = await tx.$queryRaw<Array<{ role: Role; authInvalidatedAt: Date | null }>>`
      SELECT "role", "auth_invalidated_at" AS "authInvalidatedAt" FROM "users"
      WHERE "id" = ${userId} AND "status" = 'ACTIVE' AND "deleted_at" IS NULL
      FOR SHARE ${skip}
    `;
    if (accounts.length !== 1) return null;
    const memberships = await tx.$queryRaw<Array<{ role: AdminStaffRole; sessionEpoch: string }>>`
      SELECT "role", "session_epoch" AS "sessionEpoch" FROM "admin_memberships"
      WHERE "user_id" = ${userId} AND "status" = 'ACTIVE'
      FOR SHARE ${skip}
    `;
    return memberships.length === 1
      ? {
          staffRole: memberships[0]!.role,
          sessionEpoch: memberships[0]!.sessionEpoch,
          authInvalidatedAt: accounts[0]!.authInvalidatedAt,
        }
      : null;
  }
}
