import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Realm admission only. The current participant capability, assigned athlete
 * side and transactional completion invariants remain authoritative in core. */
@Policy()
export class AssignmentCompletionAuthorizationPolicy {
  completePersonalAssignment(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireCompletePersonalAssignment(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.completePersonalAssignment(principal)) {
      throw new ForbiddenException('Only active participants can access program assignments');
    }
    return true;
  }
}
