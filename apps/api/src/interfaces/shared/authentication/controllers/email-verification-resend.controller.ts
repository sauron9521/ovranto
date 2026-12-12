import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { CurrentUser, EmailVerificationService } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { authorizeAuthOwner } from '../policies/auth-owner-authorization.policy.js';
import {
  ConflictException,
  Controller,
  HttpCode,
  Logger,
  Post,
  ServiceUnavailableException,
  UseGuards,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  AuthNoStoreInterceptor,
  type VerificationResendActor,
  VerificationResendRateLimitGuard,
} from '#core/authentication/public-api';
import { ApiAcceptedResponse } from '@nestjs/swagger';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';

@UseInterceptors(AuthNoStoreInterceptor)
@Controller('auth/email')
export class EmailVerificationResendController {
  // Preserve the existing log category for operational continuity.
  private readonly logger = new Logger('EmailVerificationController');

  constructor(
    private readonly emailVerificationService: EmailVerificationService,
    private readonly authorization: AuthorizationService,
  ) {}

  @UseGuards(VerificationResendRateLimitGuard)
  @StableHttpOperation('EmailVerificationController', 'resend', 'EmailVerification', {
    limit: 3,
    ttl: 60_000,
  })
  @AuthorizeAfterValidation('ordinary-owner')
  @Post('verification')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiAcceptedResponse({ description: 'Verification email request accepted; no response body.' })
  @HttpCode(202)
  async resend(@CurrentUser() user: VerificationResendActor): Promise<void> {
    if (user.emailVerified) {
      throw new ConflictException('Email address already verified');
    }
    await authorizeAuthOwner(this.authorization, user.id);
    try {
      await this.emailVerificationService.send(user);
    } catch {
      // Do not expose or log email addresses, verification links or SMTP errors.
      this.logger.warn('AUTH_VERIFICATION_EMAIL_RESEND_FAILED');
      throw new ServiceUnavailableException(
        'Verification email is temporarily unavailable. Please retry later.',
      );
    }
  }
}
