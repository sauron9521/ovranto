import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

import { AuthenticationModule } from '../authentication.module.js';
import {
  LegacyAdminCatalogSessionAuthority,
  AdminSessionFacade,
  AdminSignInService,
  CredentialsService,
  AuthHttpQuotaFacade,
  DeletionCookieIntakeAuth,
} from '../public-api.js';
import { AuthAccountThrottleService } from '../services/auth-account-throttle.service.js';
import { PersistedAdminSessionAuthorityService } from '../services/persisted-admin-session-authority.service.js';
import { AdminMembershipShadowService } from '../services/admin-membership-shadow.service.js';
import { AdminAuthenticationEvents } from '../services/admin-authentication-events.service.js';
import { AdminCookieAuthService } from '../services/admin-cookie-auth.service.js';
import { PrismaSessionStore } from '../stores/prisma-session.store.js';
import { PrismaTokenStore } from '../stores/prisma-token.store.js';
import { PrismaMfaStore } from '../stores/prisma-mfa.store.js';
import { AdminMfaSessionReader } from '../stores/admin-mfa-session-reader.js';
import { TokenCleanupService } from '../services/token-cleanup.service.js';

describe('AuthenticationModule public dependency boundary', () => {
  it('exports only narrow Auth contracts, keeping stores and cookie internals private', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AuthenticationModule,
    ) as unknown[];
    const exports = Reflect.getMetadata(MODULE_METADATA.EXPORTS, AuthenticationModule) as unknown[];
    const contracts = [
      LegacyAdminCatalogSessionAuthority,
      AdminSessionFacade,
      AdminSignInService,
      CredentialsService,
      AuthHttpQuotaFacade,
      DeletionCookieIntakeAuth,
    ];
    expect(exports).toEqual(contracts);
    for (const contract of contracts) expect(providers).toContain(contract);
    for (const internal of [
      PrismaSessionStore,
      PrismaTokenStore,
      PrismaMfaStore,
      AdminCookieAuthService,
      AdminAuthenticationEvents,
      AdminMembershipShadowService,
      PersistedAdminSessionAuthorityService,
      AuthAccountThrottleService,
      AdminMfaSessionReader,
      TokenCleanupService,
    ]) {
      expect(providers).toContain(internal);
      expect(exports).not.toContain(internal);
    }
  });
});
