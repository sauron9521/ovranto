import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

import type { AdminUsersQuery } from '../dto/admin-users-query.dto.js';
import { UsersRepository } from '../repositories/users.repository.js';

export type AdminUsersReadActor = {
  id: string;
  role: 'ATHLETE' | 'TRAINER' | 'ADMIN';
};

/** Narrow privileged directory read boundary. The caller supplies the authenticated actor. */
@Injectable()
export class AdminUsersReadService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly config: ConfigService,
  ) {}

  private assertOperator(actor: AdminUsersReadActor): void {
    const elevated = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    if (!actor?.id || !hasAdminPermission(actor.role, 'admin.accounts.read', actor.id, elevated)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
  }

  /** Dormant aggregate only. No controller or client contract is enabled. */
  readRegistrationMetrics(actor: AdminUsersReadActor, asOf = new Date()) {
    const elevated = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    if (!actor?.id || !hasAdminPermission(actor.role, 'admin.metrics.read', actor.id, elevated)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return this.repository.readRegistrationMetricsForAdmin(actor.id, asOf);
  }

  listForAdmin(query: AdminUsersQuery, actor: AdminUsersReadActor) {
    this.assertOperator(actor);
    return this.repository.listForAdmin(query, actor.id);
  }

  findForAdminDetails(userId: string, actor: AdminUsersReadActor) {
    this.assertOperator(actor);
    return this.repository.findForAdminDetails(userId, actor.id);
  }
}
