import { Policy } from '@nestjs/authorization';
import { ForbiddenException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

/**
 * Feature-owned policy for the AUTHZ04 trainer review queue and decisions.
 * Existing permission registry is the sole authority.
 */
@Policy()
export class TrainerReviewAuthorizationPolicy {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  private hasReviewAccess(principal: HttpAuthorizationPrincipal | null): boolean {
    if (principal?.realm !== 'admin') return false;
    const elevated = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    return hasAdminPermission(principal.role, 'admin.accounts.manage', principal.id, elevated);
  }

  readPending(principal: HttpAuthorizationPrincipal | null): boolean {
    return this.hasReviewAccess(principal);
  }

  decide(principal: HttpAuthorizationPrincipal | null): boolean {
    return this.hasReviewAccess(principal);
  }

  requireDecide(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.decide(principal)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return true;
  }

  /** Retain the legacy route-specific 403 body without a second guard. */
  requireReadPending(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.readPending(principal)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return true;
  }
}
