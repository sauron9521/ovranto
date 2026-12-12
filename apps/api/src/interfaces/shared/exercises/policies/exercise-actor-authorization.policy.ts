import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import type { ExerciseActor } from '#core/exercises/public-api';

const actorSchema = z.object({ id: z.uuid(), role: z.enum(['ATHLETE', 'TRAINER', 'ADMIN']) });

/** Admission of an existing authenticated actor, not a role or resource grant.
 * The core remains authoritative for current capabilities and ownership. */
@Policy()
export class ExerciseActorAuthorizationPolicy {
  accessAsActor(actor: ExerciseActor | null): boolean {
    return actorSchema.safeParse(actor).success;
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
  const parsed = actorSchema.safeParse(authenticatedActor);
  if (!parsed.success) throw new ForbiddenException('Insufficient permissions');
  const actor = Object.freeze(parsed.data);
  await authorization.authorize(ExerciseActorAuthorizationPolicy, 'requireAccessAsActor', actor);
  return actor;
}
