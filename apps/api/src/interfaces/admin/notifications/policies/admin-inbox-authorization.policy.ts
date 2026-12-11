import { Policy } from '@nestjs/authorization';
import { ForbiddenException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { isAdminReviewOperator } from '#core/notifications/public-api';

@Policy()
export class AdminInboxAuthorizationPolicy {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  private hasInboxAccess(principal: HttpAuthorizationPrincipal | null): boolean {
    return (
      principal?.realm === 'admin' &&
      isAdminReviewOperator(this.config.get('SUPERADMIN_USER_IDS'), principal.id)
    );
  }

  readInbox(principal: HttpAuthorizationPrincipal | null): boolean {
    return this.hasInboxAccess(principal);
  }

  markRead(principal: HttpAuthorizationPrincipal | null): boolean {
    return this.hasInboxAccess(principal);
  }

  requireMarkRead(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.markRead(principal)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return true;
  }

  requireReadInbox(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.readInbox(principal)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    return true;
  }
}
