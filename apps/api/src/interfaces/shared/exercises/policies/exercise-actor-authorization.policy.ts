import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { projectAuthenticatedActor } from '#common/authorization/authenticated-identity';
import type { ExerciseActor } from '#core/exercises/public-api';

/** Admission of an existing authenticated actor, not a role or resource grant.
 * The core remains authoritative for current capabilities and ownership. */
@Policy()
export class ExerciseActorAuthorizationPolicy {
  accessAsActor(actor: ExerciseActor | null): boolean {
    return projectAuthenticatedActor(actor) !== null;
  }

  requireAccessAsActor(actor: ExerciseActor | null): boolean {
    if (!this.accessAsActor(actor)) throw new ForbiddenException('Insufficient permissions');
    return true;
  }
}

export async function authorizeExerciseActor(
  authorization: AuthorizationService,
  authenticatedActor: unknown,
): Promise<ExerciseActor> {
  const actor = projectAuthenticatedActor(authenticatedActor);
  if (!actor) throw new ForbiddenException('Insufficient permissions');
  await authorization.authorize(ExerciseActorAuthorizationPolicy, 'requireAccessAsActor', actor);
  return actor;
}
