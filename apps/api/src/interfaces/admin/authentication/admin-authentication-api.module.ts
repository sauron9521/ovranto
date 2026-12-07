import { Module } from '@nestjs/common';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { legacyAdminBrowserSignInProvider } from './admin-browser-sign-in.provider.js';
import { legacyAdminBrowserSignOutProvider } from './admin-browser-sign-out.provider.js';
import { AdminAuthController } from './controllers/admin-auth.controller.js';
import { AdminSessionsController } from './controllers/admin-sessions.controller.js';

@Module({
  imports: [AuthenticationModule],
  controllers: [AdminAuthController, AdminSessionsController],
  providers: [legacyAdminBrowserSignInProvider, legacyAdminBrowserSignOutProvider],
})
export class AdminAuthenticationApiModule {}
