import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';

type NotificationOwner = Readonly<{ id: string }>;
const ownerIdSchema = z.uuid();

/** Authenticated owner identity only. No role or delivery authority is granted. */
@Policy()
export class NotificationOwnerAuthorizationPolicy {
  accessOwnNotifications(owner: NotificationOwner | null): boolean {
    return ownerIdSchema.safeParse(owner?.id).success;
  }

  requireAccessOwnNotifications(owner: NotificationOwner | null): boolean {
    if (!this.accessOwnNotifications(owner)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}

export async function authorizeNotificationOwner(
  authorization: AuthorizationService,
  authenticatedId: unknown,
): Promise<void> {
  const parsed = ownerIdSchema.safeParse(authenticatedId);
  if (!parsed.success) throw new ForbiddenException('Insufficient permissions');
  await authorization.authorize(
    NotificationOwnerAuthorizationPolicy,
    'requireAccessOwnNotifications',
    Object.freeze({ id: parsed.data }),
  );
}
