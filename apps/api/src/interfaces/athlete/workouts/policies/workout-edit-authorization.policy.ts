import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Realm admission only: ownership, state, revision and write capability
 * are checked by the existing service and transactional repository. */
@Policy()
export class WorkoutEditAuthorizationPolicy {
  editPersonalWorkout(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireEditPersonalWorkout(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.editPersonalWorkout(principal)) {
      throw new ForbiddenException('Only athletes can manage personal workouts');
    }
    return true;
  }
}
