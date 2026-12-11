import { Policy } from '@nestjs/authorization';
import { ForbiddenException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

/**
 * Feature-owned read-only policy for the AUTHZ04 trainer review queue slice.
 * Existing permission registry is the sole authority.
 */
@Policy()
export class TrainerReviewAuthorizationPolicy {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  readPending(principal: HttpAuthorizationPrincipal | null): boolean {
    if (principal?.realm !== 'admin') return false;
    const elevated = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    return hasAdminPermission(principal.role, 'admin.accounts.manage', principal.id, elevated);
  }

  /** Retain the legacy route-specific 403 body without a second guard. */
  requireReadPending(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.readPending(principal)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return true;
  }
}
