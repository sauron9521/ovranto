import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Admission only: ownership, current capability and transition fences remain
 * in the existing service and transactional repository paths. */
@Policy()
export class WorkoutLifecycleAuthorizationPolicy {
  transitionPersonalWorkout(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireTransitionPersonalWorkout(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.transitionPersonalWorkout(principal)) {
      throw new ForbiddenException('Only athletes can manage personal workouts');
    }
    return true;
  }
}
