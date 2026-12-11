import { Policy } from '@nestjs/authorization';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

/**
 * Feature-owned read-only candidate for AUTHZ04.
 * Existing permission registry is the sole authority. Do not register
 * this policy in production until the Admin route slice is reviewed.
 */
@Policy()
export class AdminDashboardAuthorizationPolicy {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  readMetrics(principal: HttpAuthorizationPrincipal | null): boolean {
    if (principal?.realm !== 'admin') return false;
    const elevated = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    return hasAdminPermission(principal.role, 'admin.metrics.read', principal.id, elevated);
  }
}
