import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AuthOwnerAuthorizationPolicy } from './policies/auth-owner-authorization.policy.js';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { EmailVerificationResendController } from './controllers/email-verification-resend.controller.js';
import { SessionsController } from './controllers/sessions.controller.js';

@Module({
  imports: [AuthenticationModule, ApiAuthorizationModule],
  providers: [AuthOwnerAuthorizationPolicy],
  controllers: [EmailVerificationResendController, SessionsController],
})
export class SharedAuthenticationApiModule {}
