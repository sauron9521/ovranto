import { Policy } from '@nestjs/authorization';
import type { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { projectAuthenticatedOwner } from '#common/authorization/authenticated-identity';

type NotificationOwner = Readonly<{ id: string }>;

/** Authenticated owner identity only. No role or delivery authority is granted. */
@Policy()
export class NotificationOwnerAuthorizationPolicy {
  accessOwnNotifications(owner: NotificationOwner | null): boolean {
    return projectAuthenticatedOwner(owner?.id) !== null;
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
  const owner = projectAuthenticatedOwner(authenticatedId);
  if (!owner) throw new ForbiddenException('Insufficient permissions');
  await authorization.authorize(
    NotificationOwnerAuthorizationPolicy,
    'requireAccessOwnNotifications',
    owner,
  );
}
