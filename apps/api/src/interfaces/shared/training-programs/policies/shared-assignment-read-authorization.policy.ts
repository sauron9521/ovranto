import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import type { TrainingProgramActor } from '#core/training-programs/public-api';

/** Realm admission only. Current participant capability and resource
 * scope remain authoritative in the existing service and repository. */
@Policy()
export class SharedAssignmentReadAuthorizationPolicy {
  accessAsParticipant(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireAccessAsParticipant(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.accessAsParticipant(principal)) {
      throw new ForbiddenException('Only active participants can access program assignments');
    }
    return true;
  }
}

export async function authorizeSharedAssignmentRead(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<TrainingProgramActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only active participants can access program assignments');
  }
  await authorization.authorize(
    SharedAssignmentReadAuthorizationPolicy,
    'requireAccessAsParticipant',
    principal,
  );
  return { id: principal.id, role: principal.role };
}
