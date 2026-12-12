import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { UnauthorizedException } from '@nestjs/common';
import { projectAuthenticatedOwner } from '#common/authorization/authenticated-identity';

type Owner = Readonly<{ id: string }>;

/** Identity admission only. Existing application and persistence checks
 * remain authoritative; no role or capability is granted. */
@Policy()
export class ApplicantOwnerAuthorizationPolicy {
  accessOwnResource(owner: Owner | null): boolean {
    return projectAuthenticatedOwner(owner?.id) !== null;
  }

  requireAccessOwnResource(owner: Owner | null): boolean {
    if (!this.accessOwnResource(owner)) {
      throw new UnauthorizedException('Account session is no longer valid');
    }
    return true;
  }
}

export async function authorizeApplicantOwner(
  authorization: AuthorizationService,
  authenticatedId: unknown,
): Promise<string> {
  const owner = projectAuthenticatedOwner(authenticatedId);
  if (!owner) throw new UnauthorizedException('Account session is no longer valid');
  await authorization.authorize(
    ApplicantOwnerAuthorizationPolicy,
    'requireAccessOwnResource',
    owner,
  );
  return owner.id;
}
