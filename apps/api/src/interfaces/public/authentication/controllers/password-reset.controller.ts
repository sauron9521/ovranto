import { PasswordResetService, Public } from '@nestjs/authentication';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  UseGuards,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  AuthNoStoreInterceptor,
  emailSchema,
  resetPasswordSchema,
  type EmailInput,
  type ResetPasswordInput,
  AccountRecoveryRateLimitGuard,
} from '#core/authentication/public-api';
import { ApiAcceptedResponse, ApiOkResponse } from '@nestjs/swagger';
import { sessionSignInResponseSchema } from '#infra/openapi/response-contracts';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';

@Public()
@UseInterceptors(AuthNoStoreInterceptor)
@Controller('auth/password-reset')
export class PasswordResetController {
  constructor(private readonly passwordResetService: PasswordResetService) {}

  @UseGuards(AccountRecoveryRateLimitGuard)
  @StableHttpOperation('PasswordResetController', 'forgot', 'PasswordReset', {
    limit: 3,
    ttl: 60_000,
  })
  @Post('forgot')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiAcceptedResponse({ description: 'Password reset request accepted; no response body.' })
  @HttpCode(202)
  async forgot(@Body({ schema: emailSchema }) body: EmailInput): Promise<void> {
    return this.passwordResetService.request(body.email);
  }

  @StableHttpOperation('PasswordResetController', 'reset', 'PasswordReset', {
    limit: 3,
    ttl: 60_000,
  })
  @Post('reset')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOkResponse({
    description: 'Password reset completed; reports session MFA state.',
    schema: sessionSignInResponseSchema,
  })
  @HttpCode(200)
  async reset(@Body({ schema: resetPasswordSchema }) body: ResetPasswordInput) {
    const result = await this.passwordResetService.reset(body.token, body.password, {
      signIn: true,
    });
    if (!result) {
      throw new BadRequestException('Invalid or expired link');
    }
    return { mfaRequired: result.signedIn?.session.mfa === 'pending' };
  }
}
