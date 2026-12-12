import { AuthorizationGuard } from '@nestjs/authorization';
import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ADMIN_COOKIE_ROUTE } from '../auth/admin-cookie-route.js';
import {
  AUTHORIZATION_EXECUTION,
  type PostValidationAuthorizationIdentity,
} from './authorization-execution.decorator.js';

// Pinned metadata contract of @nestjs/authorization 1.0.0 and the existing
// authentication package. The complete live route inventory tests these keys.
const AUTH_PUBLIC = Symbol.for('@nestjs/authentication:public');
const AUTH_ROUTE = 'authentication:route';
const CAN = 'authorization:can';
const ANYONE = 'authorization:can-anyone';

export type AuthorizationExecutionCategory =
  PostValidationAuthorizationIdentity | 'local-guard' | 'optional' | 'public';

const deferredIdentities: readonly PostValidationAuthorizationIdentity[] = [
  'ordinary-strict',
  'ordinary-owner',
  'ordinary-actor',
  'admin',
];

function isDeferredIdentity(value: unknown): value is PostValidationAuthorizationIdentity {
  return deferredIdentities.some((identity) => identity === value);
}

/** Structural declaration validation only. Never evaluates a policy or
 * replaces authentication, local guards, post-DTO checks or resource checks. */
export function classifyAuthorizationDeclaration(
  controller: object,
  handler: object,
): AuthorizationExecutionCategory | null {
  if ([AUTHORIZATION_EXECUTION, CAN, ANYONE].some((key) => Reflect.hasMetadata(key, controller))) {
    return null;
  }
  const deferred: unknown = Reflect.getOwnMetadata(AUTHORIZATION_EXECUTION, handler);
  const requirements: unknown = Reflect.getOwnMetadata(CAN, handler);
  const anyone: unknown = Reflect.getOwnMetadata(ANYONE, handler);
  if (deferred !== undefined && !isDeferredIdentity(deferred)) return null;
  if (requirements !== undefined && (!Array.isArray(requirements) || requirements.length !== 1))
    return null;
  if (anyone !== undefined && anyone !== true) return null;
  const publicRoute =
    (Reflect.getMetadata(AUTH_PUBLIC, handler) ?? Reflect.getMetadata(AUTH_PUBLIC, controller)) ===
    true;
  const auth = {
    ...Reflect.getMetadata(AUTH_ROUTE, controller),
    ...Reflect.getMetadata(AUTH_ROUTE, handler),
  } as { optional?: boolean };
  const admin =
    (Reflect.getMetadata(ADMIN_COOKIE_ROUTE, handler) ??
      Reflect.getMetadata(ADMIN_COOKIE_ROUTE, controller)) === true;
  const guards = [
    ...((Reflect.getMetadata(GUARDS_METADATA, controller) ?? []) as unknown[]),
    ...((Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as unknown[]),
  ];
  const localCount = guards.filter((guard) => guard === AuthorizationGuard).length;
  if (localCount !== (requirements === undefined ? 0 : 1)) return null;
  if (
    [deferred !== undefined, requirements !== undefined, anyone === true, publicRoute].filter(
      Boolean,
    ).length !== 1
  ) {
    return null;
  }
  if (publicRoute) return admin ? null : 'public';
  if (anyone === true) return !admin && auth.optional === true ? 'optional' : null;
  if (auth.optional === true) return null;
  if (isDeferredIdentity(deferred)) return admin === (deferred === 'admin') ? deferred : null;
  return 'local-guard';
}

/**
 * Candidate declaration gate for an isolated rehearsal. Intentionally not
 * registered in any application module. Existing route-local authorization
 * remains authoritative and runs in its original phase exactly once.
 */
@Injectable()
export class AuthorizationDeclarationGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (
      context.getType() !== 'http' ||
      !classifyAuthorizationDeclaration(context.getClass(), context.getHandler())
    ) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}
