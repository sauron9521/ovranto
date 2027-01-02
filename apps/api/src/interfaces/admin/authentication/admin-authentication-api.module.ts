import { Module } from '@nestjs/common';
import { AdminMfaController } from './controllers/admin-mfa.controller.js';
import { legacyAdminBrowserTotpProvider } from './admin-browser-totp.provider.js';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AdminSessionAuthorizationPolicy } from './policies/admin-session-authorization.policy.js';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { legacyAdminBrowserSignInProvider } from './admin-browser-sign-in.provider.js';
import { legacyAdminBrowserSignOutProvider } from './admin-browser-sign-out.provider.js';
import { AdminAuthController } from './controllers/admin-auth.controller.js';
import { AdminSessionsController } from './controllers/admin-sessions.controller.js';
import { AdminSignOutController } from './controllers/admin-sign-out.controller.js';

@Module({
  imports: [AuthenticationModule, ApiAuthorizationModule],
  controllers: [
    AdminAuthController,
    AdminSessionsController,
    AdminSignOutController,
    AdminMfaController,
  ],
  providers: [
    legacyAdminBrowserSignInProvider,
    legacyAdminBrowserSignOutProvider,
    legacyAdminBrowserTotpProvider,
    AdminSessionAuthorizationPolicy,
  ],
})
export class AdminAuthenticationApiModule {}
