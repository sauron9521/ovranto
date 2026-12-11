import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { z } from 'zod';

import { ADMIN_COOKIE_ROUTE } from '../auth/admin-cookie-route.js';
import { ADMIN_SESSION_PURPOSE } from '../auth/admin-session-purpose.guard.js';

const ordinaryIdentity = z.object({
  id: z.uuid(),
  role: z.enum(['ATHLETE', 'TRAINER']),
});

/**
 * Minimal identity for ordinary HTTP policies, not a capability snapshot.
 * Never derive privileges from role alone or pass session records to policies.
 */
export type OrdinaryAuthorizationPrincipal = Readonly<{
  realm: 'ordinary';
  id: string;
  role: 'ATHLETE' | 'TRAINER';
}>;

/**
 * Run only AFTER AuthenticationGuard. The authentication provider owns the
 * request.user/session fields. Do not read credentials, body or headers here.
 * Privileged routes, unsupported transports and malformed identities deny.
 * A separately reviewed Admin adapter must prove the dedicated cookie realm
 * and assurance; an ADMIN role or route marker alone cannot establish it.
 */
export function readOrdinaryAuthorizationPrincipal(
  context: ExecutionContext,
): OrdinaryAuthorizationPrincipal | null {
  if (context.getType() !== 'http') return null;
  const adminRoute = new Reflector().getAllAndOverride<boolean>(ADMIN_COOKIE_ROUTE, [
    context.getHandler(),
    context.getClass(),
  ]);
  if (adminRoute) return null;

  const request = context.switchToHttp().getRequest<{
    user?: unknown;
    session?: { userId?: unknown; metadata?: { purpose?: unknown }; mfa?: unknown } | null;
  }>();
  const identity = ordinaryIdentity.safeParse(request.user);
  if (!identity.success) return null;
  const session = request.session;
  if (
    session != null &&
    (session.userId !== identity.data.id ||
      session.metadata?.purpose === ADMIN_SESSION_PURPOSE ||
      (session.mfa !== undefined && session.mfa !== 'verified'))
  ) {
    return null;
  }
  return Object.freeze({ realm: 'ordinary', id: identity.data.id, role: identity.data.role });
}
