import { AuthenticationRegistry } from '@nestjs/authentication';
import { Injectable, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import {
  clearAdminCookieEvidence,
  recordAdminCookieEvidence,
} from '#common/auth/admin-cookie-evidence';
import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { ADMIN_SESSION_PURPOSE } from '#common/auth/admin-session-purpose.guard';
import { UsersAuthFacade } from '#core/accounts/public-api';
import { readAdminMfaAssurance } from '../stores/admin-mfa-session-scope.js';
import { AdminMembershipShadowService } from '../services/admin-membership-shadow.service.js';
import { AdminCookieAuthService } from '../services/admin-cookie-auth.service.js';

/**
 * Scoped provider: it is in the global auth registry but MUST return null
 * on non-Admin routes. Ordinary API access never reads __Host-admin-sid.
 */
@Injectable()
export class AdminSessionAuth extends AdminSessionCookieProvider {
  constructor(
    private readonly users: UsersAuthFacade,
    private readonly cookies: AdminCookieAuthService,
    private readonly reflector: Reflector,
    registry: AuthenticationRegistry,
    private readonly membershipShadow: AdminMembershipShadowService,
  ) {
    super();
    registry.registerProvider(this, { order: 2 });
  }

  async authenticate(context: ExecutionContext) {
    const explicit = this.reflector.getAllAndOverride<boolean>(ADMIN_COOKIE_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!explicit || context.getType() !== 'http') return null;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      method?: string;
    }>();
    clearAdminCookieEvidence(request);
    const record = await this.cookies.validateAdminSession({
      headers: request.headers,
      method: request.method ?? 'GET',
    });
    if (record?.metadata?.purpose !== ADMIN_SESSION_PURPOSE) return null;
    // The persisted string is not a trusted enum at runtime. The package
    // rejects pending MFA, but an unknown value must not become ordinary auth.
    if (record.mfa !== undefined && record.mfa !== 'verified') {
      return null;
    }

    // Recovery grants are never principals on existing Admin routes.
    if (record.mfa === 'verified' && readAdminMfaAssurance(record) !== 'totp') return null;

    const user = await this.users.findUserById(record.userId);
    if (!user) {
      await this.cookies.discardAdminSession(record.id, record.userId);
      return null;
    }
    await this.membershipShadow.observe('session', user.id);
    // Preserve the legacy authentication/authorization split: the route
    // guard returns 403 for a demoted password-only principal. A scoped MFA
    // session additionally requires the current Admin role at this boundary.
    if (record.mfa === 'verified' && user.role !== 'ADMIN') return null;
    if (user.role === 'ADMIN') {
      recordAdminCookieEvidence(
        request,
        user,
        record,
        record.mfa === 'verified' ? 'totp' : 'legacy-password',
      );
    }
    return { user, session: record, mfa: record.mfa };
  }
}
