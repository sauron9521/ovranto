import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Ordinary realm admission only. Current trainer approval and scoped
 * aggregate reads remain authoritative in the application and repository. */
@Policy()
export class TrainerDashboardAuthorizationPolicy {
  readDashboard(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireReadDashboard(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.readDashboard(principal)) {
      throw new ForbiddenException('Current trainer approval is required');
    }
    return true;
  }
}
