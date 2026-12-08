import { Module } from '@nestjs/common';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { legacyAdminBrowserSignInProvider } from './admin-browser-sign-in.provider.js';
import { legacyAdminBrowserSignOutProvider } from './admin-browser-sign-out.provider.js';
import { AdminAuthController } from './controllers/admin-auth.controller.js';
import { AdminSessionsController } from './controllers/admin-sessions.controller.js';
import { AdminSignOutController } from './controllers/admin-sign-out.controller.js';

@Module({
  imports: [AuthenticationModule],
  controllers: [AdminAuthController, AdminSessionsController, AdminSignOutController],
  providers: [legacyAdminBrowserSignInProvider, legacyAdminBrowserSignOutProvider],
})
export class AdminAuthenticationApiModule {}
