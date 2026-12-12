import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Session self-service, not an administrative business permission or step-up. */
@Policy()
export class AdminSessionAuthorizationPolicy {
  accessOwnSession(principal: HttpAuthorizationPrincipal | null): boolean {
    return (
      principal?.realm === 'admin' &&
      principal.role === 'ADMIN' &&
      (principal.assurance === 'legacy-password' || principal.assurance === 'totp')
    );
  }

  requireOwnSession(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.accessOwnSession(principal)) {
      throw new ForbiddenException('Administrative session required');
    }
    return true;
  }
}
