import { Module } from '@nestjs/common';
import { RateLimitStorageModule } from '#common/rate-limit/rate-limit-storage.module';
import { AccountsModule } from '#core/accounts/accounts.module';

import { EmailVerificationMailer } from './mailers/email-verification.mailer.js';
import { PasswordResetMailer } from './mailers/password-reset.mailer.js';
import { JwtAuth } from './providers/jwt-auth.provider.js';
import { SessionAuth } from './providers/session-auth.provider.js';
import { AdminSessionAuth } from './providers/admin-session-auth.provider.js';
import { AdminMfaSessionReader } from './stores/admin-mfa-session-reader.js';
import { AdminMfaChallengeService } from './services/admin-mfa-challenge.service.js';
import { AdminMfaReplacementService } from './services/admin-mfa-replacement.service.js';
import { AdminMfaRecoveryService } from './services/admin-mfa-recovery.service.js';
import { AdminMfaEnrollmentService } from './services/admin-mfa-enrollment.service.js';
import { AdminAuthenticationEvents } from './services/admin-authentication-events.service.js';
import { AdminCookieAuthService } from './services/admin-cookie-auth.service.js';
import { LegacyAdminCatalogSessionAuthority } from './services/legacy-admin-catalog-session-authority.service.js';
import { AdminSessionFacade } from './services/admin-session.facade.js';
import { PersistedAdminSessionAuthorityService } from './services/persisted-admin-session-authority.service.js';
import { AdminMembershipShadowService } from './services/admin-membership-shadow.service.js';
import { AdminSignInService } from './services/admin-sign-in.service.js';
import { AuthHttpQuotaFacade } from './services/auth-http-quota.facade.js';
import { CredentialsService } from './services/credentials.service.js';
import { TokenCleanupService } from './services/token-cleanup.service.js';
import { AuthAccountThrottleService } from './services/auth-account-throttle.service.js';
import { AuthCleanupLockService } from './services/auth-cleanup-lock.service.js';
import { DeletionCookieIntakeAuth } from './services/deletion-cookie-intake-auth.js';
import { PrismaMfaStore } from './stores/prisma-mfa.store.js';
import { PrismaSessionStore } from './stores/prisma-session.store.js';
import { PrismaTokenStore } from './stores/prisma-token.store.js';

@Module({
  imports: [AccountsModule, RateLimitStorageModule],
  controllers: [],
  providers: [
    DeletionCookieIntakeAuth,
    AuthAccountThrottleService,
    SessionAuth,
    AdminCookieAuthService,
    AdminAuthenticationEvents,
    LegacyAdminCatalogSessionAuthority,
    AdminSessionFacade,
    AdminSignInService,
    AdminMembershipShadowService,
    PersistedAdminSessionAuthorityService,
    AuthHttpQuotaFacade,
    AdminMfaEnrollmentService,
    AdminMfaChallengeService,
    AdminMfaRecoveryService,
    AdminMfaReplacementService,
    AdminMfaSessionReader,
    AdminSessionAuth,
    CredentialsService,
    EmailVerificationMailer,
    JwtAuth,
    PasswordResetMailer,
    PrismaMfaStore,
    PrismaSessionStore,
    PrismaTokenStore,
    TokenCleanupService,
    AuthCleanupLockService,
  ],
  exports: [
    LegacyAdminCatalogSessionAuthority,
    AdminSessionFacade,
    AdminSignInService,
    CredentialsService,
    AuthHttpQuotaFacade,
    DeletionCookieIntakeAuth,
  ],
})
export class AuthenticationModule {}
