import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Ordinary realm admission only. The service checks current Athlete
 * capability and the repository owns exercise, relationship and write fences. */
@Policy()
export class ExerciseTrainerAccessAuthorizationPolicy {
  managePersonalExerciseAccess(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireManagePersonalExerciseAccess(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.managePersonalExerciseAccess(principal)) {
      throw new ForbiddenException('Only athletes can share their personal exercises');
    }
    return true;
  }
}
