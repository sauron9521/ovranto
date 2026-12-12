import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { projectAuthenticatedOwner } from '#common/authorization/authenticated-identity';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';

/** Admission only. Persisted capability, ownership and transaction checks
 * remain in the existing repositories. */
@Policy()
export class TemplateLibraryAuthorizationPolicy {
  accessAsOwner(owner: Readonly<{ id: string }> | null): boolean {
    return projectAuthenticatedOwner(owner?.id) !== null;
  }

  requireShareGrantOwner(owner: Readonly<{ id: string }> | null): boolean {
    if (!this.accessAsOwner(owner))
      throw new ForbiddenException('Template sharing is not available');
    return true;
  }

  requireShareContentOwner(owner: Readonly<{ id: string }> | null): boolean {
    if (!this.accessAsOwner(owner)) throw new NotFoundException('Shared template not found');
    return true;
  }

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

/** These two routes deliberately retain the repository's error precedence.
 * Authenticate identity only; never infer recipient or trainer authority. */
export async function authorizeTemplateShareOwner(
  authorization: AuthorizationService,
  authenticatedId: unknown,
  action: 'requireShareGrantOwner' | 'requireShareContentOwner',
): Promise<string> {
  const owner = projectAuthenticatedOwner(authenticatedId);
  if (!owner) {
    if (action === 'requireShareContentOwner')
      throw new NotFoundException('Shared template not found');
    throw new ForbiddenException('Template sharing is not available');
  }
  await authorization.authorize(TemplateLibraryAuthorizationPolicy, action, owner);
  return owner.id;
}
