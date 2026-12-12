import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { projectAuthenticatedActor } from '#common/authorization/authenticated-identity';
import type { TrainerAthleteActor } from '#core/trainer-athlete-relationships/public-api';

/** Admission of an existing authenticated actor, not a role or resource grant.
 * The core remains authoritative for current capabilities and ownership. */
@Policy()
export class InvitationActorAuthorizationPolicy {
  accessAsActor(actor: TrainerAthleteActor | null): boolean {
    return projectAuthenticatedActor(actor) !== null;
  }

  requireAccessAsActor(actor: TrainerAthleteActor | null): boolean {
    if (!this.accessAsActor(actor)) throw new ForbiddenException('Insufficient permissions');
    return true;
  }
}

export async function authorizeInvitationActor(
  authorization: AuthorizationService,
  authenticatedActor: unknown,
): Promise<TrainerAthleteActor> {
  const actor = projectAuthenticatedActor(authenticatedActor);
  if (!actor) throw new ForbiddenException('Insufficient permissions');
  await authorization.authorize(InvitationActorAuthorizationPolicy, 'requireAccessAsActor', actor);
  return actor;
}
