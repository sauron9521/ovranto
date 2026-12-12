import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import type { TrainerAthleteActor } from '#core/trainer-athlete-relationships/public-api';

const actorSchema = z.object({ id: z.uuid(), role: z.enum(['ATHLETE', 'TRAINER', 'ADMIN']) });

/** Admission of an existing authenticated actor, not a role or resource grant.
 * The core remains authoritative for current capabilities and ownership. */
@Policy()
export class InvitationActorAuthorizationPolicy {
  accessAsActor(actor: TrainerAthleteActor | null): boolean {
    return actorSchema.safeParse(actor).success;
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
  const parsed = actorSchema.safeParse(authenticatedActor);
  if (!parsed.success) throw new ForbiddenException('Insufficient permissions');
  const actor = Object.freeze(parsed.data);
  await authorization.authorize(InvitationActorAuthorizationPolicy, 'requireAccessAsActor', actor);
  return actor;
}
