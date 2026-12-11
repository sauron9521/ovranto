import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Realm admission only. Creation capability, source access, revision checks
 * and idempotency remain authoritative in the service and repository. */
@Policy()
export class WorkoutCreationAuthorizationPolicy {
  createPersonalWorkout(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireCreatePersonalWorkout(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.createPersonalWorkout(principal)) {
      throw new ForbiddenException('Only athletes can manage personal workouts');
    }
    return true;
  }
}
