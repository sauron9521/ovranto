import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';

type Owner = Readonly<{ id: string }>;
const ownerIdSchema = z.uuid();

/** Identity admission only. Existing application and persistence checks
 * remain authoritative; no role or capability is granted. */
@Policy()
export class ApplicantOwnerAuthorizationPolicy {
  accessOwnResource(owner: Owner | null): boolean {
    return ownerIdSchema.safeParse(owner?.id).success;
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
  const parsed = ownerIdSchema.safeParse(authenticatedId);
  if (!parsed.success) throw new UnauthorizedException('Account session is no longer valid');
  const owner = Object.freeze({ id: parsed.data });
  await authorization.authorize(
    ApplicantOwnerAuthorizationPolicy,
    'requireAccessOwnResource',
    owner,
  );
  return owner.id;
}
