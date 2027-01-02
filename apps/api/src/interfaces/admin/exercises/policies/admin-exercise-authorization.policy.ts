import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

@Policy()
export class AdminExerciseAuthorizationPolicy {
  requireTotp(principal: HttpAuthorizationPrincipal | null): boolean {
    if (principal?.realm !== 'admin' || principal.assurance !== 'totp') {
      throw new ForbiddenException('Administrative MFA session required');
    }
    return true;
  }
}
