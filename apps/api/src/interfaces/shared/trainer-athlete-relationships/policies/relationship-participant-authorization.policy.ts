import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import type { TrainerAthleteActor } from '#core/trainer-athlete-relationships/public-api';

/** Realm admission only. Current participant capability and resource
 * scope remain authoritative in the existing service and repository. */
@Policy()
export class RelationshipParticipantAuthorizationPolicy {
  accessAsParticipant(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireAccessAsParticipant(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.accessAsParticipant(principal)) {
      throw new ForbiddenException('Only active participants can manage relationships');
    }
    return true;
  }
}

export async function authorizeRelationshipParticipant(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<TrainerAthleteActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only active participants can manage relationships');
  }
  await authorization.authorize(
    RelationshipParticipantAuthorizationPolicy,
    'requireAccessAsParticipant',
    principal,
  );
  return { id: principal.id, role: principal.role };
}
