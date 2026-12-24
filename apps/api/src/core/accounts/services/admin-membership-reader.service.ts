import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '#common/config/app-config.types';
import {
  hasPersistedAdminPermissions,
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';
import { compareAdminPermissionModels } from '../policies/admin-membership-shadow.policy.js';
import { AdminMembershipRepository } from '../repositories/admin-membership.repository.js';
import type {
  AdminMembershipReader,
  AdminMembershipTransaction,
} from '../types/admin-membership-reader.contract.js';

@Injectable()
export class AdminMembershipReaderService implements AdminMembershipReader {
  constructor(
    private readonly repository: AdminMembershipRepository,
    @Inject(ConfigService) private readonly config: AppConfigService,
  ) {}

  async readCurrentStaffRole(userId: string) {
    return (await this.repository.findCurrentSnapshot(userId))?.staffRole ?? null;
  }

  readCurrentStaffRoleForWrite(
    tx: AdminMembershipTransaction,
    userId: string,
    lockMode?: 'skip-locked',
  ) {
    return this.repository.findCurrentRoleForWrite(tx, userId, lockMode);
  }

  async hasCurrentPermissions(userId: string, required: readonly AdminPermission[]) {
    const permissions = parseAdminPermissionRequirement(required);
    if (!permissions) return false;
    return hasPersistedAdminPermissions(await this.readCurrentStaffRole(userId), permissions);
  }

  async hasCurrentPermissionsForWrite(
    tx: AdminMembershipTransaction,
    userId: string,
    required: readonly AdminPermission[],
    lockMode?: 'skip-locked',
  ) {
    const permissions = parseAdminPermissionRequirement(required);
    if (!permissions) return false;
    return hasPersistedAdminPermissions(
      await this.readCurrentStaffRoleForWrite(tx, userId, lockMode),
      permissions,
    );
  }

  readSessionAuthorityForWrite(
    tx: AdminMembershipTransaction,
    userId: string,
    lockMode?: 'skip-locked',
  ) {
    return this.repository.findSessionAuthorityForWrite(tx, userId, lockMode);
  }

  async compareLegacyPermissions(userId: string) {
    const snapshot = await this.repository.findCurrentSnapshot(userId);
    return compareAdminPermissionModels(
      snapshot,
      userId,
      parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS')),
    );
  }
}
