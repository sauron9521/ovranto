import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { projectAuthenticatedOwner } from '#common/authorization/authenticated-identity';

type Owner = Readonly<{ id: string }>;

/** Identity admission only. Existing application and persistence checks
 * remain authoritative; no role or capability is granted. */
@Policy()
export class AccountOwnerAuthorizationPolicy {
  accessOwnResource(owner: Owner | null): boolean {
    return projectAuthenticatedOwner(owner?.id) !== null;
  }

  requireAccessOwnResource(owner: Owner | null): boolean {
    if (!this.accessOwnResource(owner)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}

export async function authorizeAccountOwner(
  authorization: AuthorizationService,
  authenticatedId: unknown,
): Promise<string> {
  const owner = projectAuthenticatedOwner(authenticatedId);
  if (!owner) throw new ForbiddenException('Insufficient permissions');
  await authorization.authorize(AccountOwnerAuthorizationPolicy, 'requireAccessOwnResource', owner);
  return owner.id;
}
