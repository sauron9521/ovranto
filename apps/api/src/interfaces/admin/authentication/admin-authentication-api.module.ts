import { Module } from '@nestjs/common';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { legacyAdminBrowserSignOutProvider } from './admin-browser-sign-out.provider.js';
import { AdminAuthController } from './controllers/admin-auth.controller.js';
import { AdminSessionsController } from './controllers/admin-sessions.controller.js';

@Module({
  imports: [AuthenticationModule],
  controllers: [AdminAuthController, AdminSessionsController],
  providers: [legacyAdminBrowserSignOutProvider],
})
export class AdminAuthenticationApiModule {}
