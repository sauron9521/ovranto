import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import type { AuthorizationService } from '@nestjs/authorization';
import type { TrainingProgramActor } from '#core/training-programs/public-api';

/** Realm admission only. Current trainer approval, owned resources and
 * transaction-time write checks remain authoritative in core. */
@Policy()
export class TrainerProgramAuthorizationPolicy {
  managePrograms(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireManagePrograms(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.managePrograms(principal)) {
      throw new ForbiddenException('Only active trainers can manage training programs');
    }
    return true;
  }
}

/** Invoke after DTO validation to preserve validation precedence. */
export async function authorizeTrainerProgram(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<TrainingProgramActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only active trainers can manage training programs');
  }
  await authorization.authorize(
    TrainerProgramAuthorizationPolicy,
    'requireManagePrograms',
    principal,
  );
  return { id: principal.id, role: principal.role };
}
