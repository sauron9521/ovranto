import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Realm admission only. Persisted Athlete capability and resource ownership
 * are checked by WorkoutsService and its scoped queries, not by role claims. */
@Policy()
export class WorkoutReadAuthorizationPolicy {
  readPersonalWorkouts(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireReadPersonalWorkouts(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.readPersonalWorkouts(principal)) {
      throw new ForbiddenException('Only athletes can manage personal workouts');
    }
    return true;
  }
}
