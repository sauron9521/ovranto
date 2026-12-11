import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Admit the verified ordinary realm only; the service retains fresh persisted
 * capability checks and every analytics query remains scoped to its owner. */
@Policy()
export class WorkoutAnalyticsAuthorizationPolicy {
  readPersonalAnalytics(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireReadPersonalAnalytics(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.readPersonalAnalytics(principal)) {
      throw new ForbiddenException('Only athletes can manage personal workouts');
    }
    return true;
  }
}
