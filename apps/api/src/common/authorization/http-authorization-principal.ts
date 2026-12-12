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

import { projectAuthenticatedActor } from './authenticated-identity.js';

/**
 * Minimal identity for ordinary HTTP policies, not a capability snapshot.
 * Never derive privileges from role alone or pass session records to policies.
 */
export type OrdinaryAuthorizationPrincipal = Readonly<{
  realm: 'ordinary';
  id: string;
  role: 'ATHLETE' | 'TRAINER';
}>;

/** Legacy ordinary credentials for an ADMIN-role account are not privileged
 * Admin credentials. This distinct category is intentionally outside the
 * strict HTTP policy principal union until route-by-route compatibility review. */
export type LegacyOrdinaryAdminAccountPrincipal = Readonly<{
  realm: 'ordinary-legacy-admin';
  id: string;
  role: 'ADMIN';
}>;

export type OrdinaryAccountAuthorizationPrincipal =
  OrdinaryAuthorizationPrincipal | LegacyOrdinaryAdminAccountPrincipal;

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
export function readOrdinaryAccountAuthorizationPrincipal(
  context: ExecutionContext,
): OrdinaryAccountAuthorizationPrincipal | null {
  if (context.getType() !== 'http') return null;
  const adminRoute = new Reflector().getAllAndOverride<boolean>(ADMIN_COOKIE_ROUTE, [
    context.getHandler(),
    context.getClass(),
  ]);
  if (adminRoute) return null;

  const request = context.switchToHttp().getRequest<{
    user?: unknown;
    session?: unknown;
  }>();
  const identity = projectAuthenticatedActor(request.user);
  if (!identity) return null;
  const session = request.session;
  if (session != null) {
    // AuthenticationGuard mirrors the provider's session value: a cookie
    // SessionRecord OR the verified JWT claim set, not always a SessionRecord.
    // Reject ambiguous shapes instead of treating them as either credential.
    if (typeof session !== 'object' || Array.isArray(session)) return null;
    const value = session as Record<string, unknown>;
    const metadata = value.metadata;
    if (
      metadata != null &&
      (typeof metadata !== 'object' ||
        Array.isArray(metadata) ||
        (metadata as Record<string, unknown>).purpose === ADMIN_SESSION_PURPOSE)
    ) {
      return null;
    }
    if (value.mfa !== undefined && value.mfa !== 'verified') return null;
    if ('userId' in value) {
      if ('sub' in value || value.userId !== identity.id) return null;
    } else {
      // The actual JwtBearerProvider has already verified the signature and
      // claims and resolved the current user. Never decode request headers here.
      if (
        value.sub !== identity.id ||
        typeof value.iat !== 'number' ||
        !Number.isFinite(value.iat) ||
        typeof value.exp !== 'number' ||
        !Number.isFinite(value.exp) ||
        'metadata' in value ||
        'mfa' in value
      )
        return null;
    }
  }
  if (identity.role === 'ADMIN') {
    return Object.freeze({ realm: 'ordinary-legacy-admin', id: identity.id, role: identity.role });
  }
  return Object.freeze({ realm: 'ordinary', id: identity.id, role: identity.role });
}

/** Existing strict policy admission is deliberately unchanged. */
export function readOrdinaryAuthorizationPrincipal(
  context: ExecutionContext,
): OrdinaryAuthorizationPrincipal | null {
  const principal = readOrdinaryAccountAuthorizationPrincipal(context);
  return principal?.realm === 'ordinary' ? principal : null;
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
