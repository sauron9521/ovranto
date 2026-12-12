import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Admission only. Persisted capability, ownership and transaction checks
 * remain in the existing repositories. */
@Policy()
export class TemplateLibraryAuthorizationPolicy {
  useLibrary(principal: HttpAuthorizationPrincipal | null): boolean {
    return principal?.realm === 'ordinary';
  }

  requireUseLibrary(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.useLibrary(principal)) {
      throw new ForbiddenException('Workout template library is not available');
    }
    return true;
  }

  requireManageShares(principal: HttpAuthorizationPrincipal | null): boolean {
    if (!this.useLibrary(principal)) {
      throw new ForbiddenException('Template sharing is not available');
    }
    return true;
  }
}

export async function authorizeTemplateLibrary(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
  action: 'requireUseLibrary' | 'requireManageShares',
): Promise<string> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException(
      action === 'requireUseLibrary'
        ? 'Workout template library is not available'
        : 'Template sharing is not available',
    );
  }
  await authorization.authorize(TemplateLibraryAuthorizationPolicy, action, principal);
  return principal.id;
}
