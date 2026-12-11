import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { z } from 'zod';

import {
  readAdminCookieEvidence,
  type AdminCookieAssurance,
} from '../auth/admin-cookie-evidence.js';
import { ADMIN_COOKIE_ROUTE } from '../auth/admin-cookie-route.js';
import { ADMIN_SESSION_PURPOSE } from '../auth/admin-session-purpose.guard.js';

const adminIdentity = z.object({ id: z.uuid(), role: z.literal('ADMIN') });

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

export type AdminAuthorizationPrincipal = Readonly<{
  realm: 'admin';
  id: string;
  role: 'ADMIN';
  assurance: AdminCookieAssurance;
}>;

export type HttpAuthorizationPrincipal =
  OrdinaryAuthorizationPrincipal | AdminAuthorizationPrincipal;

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

/**
 * Admin identity is only projected from the exact server-validated cookie
 * result on a marked route. Still require the existing AdminOriginGuard
 * and AdminSessionPurposeGuard before any opted-in authorization guard.
 * This is not a permission, fresh step-up or persisted membership grant.
 */
export function readHttpAuthorizationPrincipal(
  context: ExecutionContext,
): HttpAuthorizationPrincipal | null {
  if (context.getType() !== 'http') return null;
  const adminRoute = new Reflector().getAllAndOverride<boolean>(ADMIN_COOKIE_ROUTE, [
    context.getHandler(),
    context.getClass(),
  ]);
  if (!adminRoute) return readOrdinaryAuthorizationPrincipal(context);

  const request = context.switchToHttp().getRequest<{ user?: unknown; session?: unknown }>();
  const identity = adminIdentity.safeParse(request.user);
  if (!identity.success) return null;
  const assurance = readAdminCookieEvidence(request, request.user, request.session);
  if (!assurance) return null;
  return Object.freeze({ realm: 'admin', id: identity.data.id, role: 'ADMIN', assurance });
}

/**
 * The vendor interprets null as anonymous. An authenticated identity that
 * cannot enter the selected realm is forbidden instead. No rejected identity
 * is passed to a policy or emitted as a vendor denial event.
 * Use only on authenticated HTTP opt-in routes, after existing realm guards.
 */
export function resolveHttpAuthorizationPrincipal(
  context: ExecutionContext,
): HttpAuthorizationPrincipal | null {
  if (context.getType() !== 'http') {
    throw new ForbiddenException('Unsupported authorization context');
  }
  const principal = readHttpAuthorizationPrincipal(context);
  if (principal) return principal;
  const request = context.switchToHttp().getRequest<{ user?: unknown }>();
  if (request.user != null) {
    throw new ForbiddenException('Insufficient permissions');
  }
  return null;
}
