import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';

type Owner = Readonly<{ id: string }>;
const ownerIdSchema = z.uuid();

/** Identity admission only; existing authentication and service rules remain authoritative. */
@Policy()
export class AuthOwnerAuthorizationPolicy {
  accessOwnResource(owner: Owner | null): boolean {
    return ownerIdSchema.safeParse(owner?.id).success;
  }

  requireAccessOwnResource(owner: Owner | null): boolean {
    if (!this.accessOwnResource(owner)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}

export async function authorizeAuthOwner(
  authorization: AuthorizationService,
  authenticatedId: unknown,
): Promise<string> {
  const parsed = ownerIdSchema.safeParse(authenticatedId);
  if (!parsed.success) throw new ForbiddenException('Insufficient permissions');
  const owner = Object.freeze({ id: parsed.data });
  await authorization.authorize(AuthOwnerAuthorizationPolicy, 'requireAccessOwnResource', owner);
  return owner.id;
}
