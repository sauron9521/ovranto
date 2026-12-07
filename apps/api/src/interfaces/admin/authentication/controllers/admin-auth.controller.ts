import { Public } from '@nestjs/authentication';
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import { sessionSignInResponseSchema } from '#infra/openapi/response-contracts';
import {
  AuthNoStoreInterceptor,
  signInSchema,
  type SignInInput,
} from '#core/authentication/public-api';
import {
  ADMIN_BROWSER_SIGN_IN,
  type AdminBrowserSignIn,
} from '../admin-browser-sign-in.provider.js';

@Public()
@ApiTags('Authentication')
@UseInterceptors(AuthNoStoreInterceptor)
@Controller('auth')
export class AdminAuthController {
  constructor(@Inject(ADMIN_BROWSER_SIGN_IN) private readonly browserSignIn: AdminBrowserSignIn) {}

  /**
   * Explicitly issue an admin-purpose cookie only after fresh password proof.
   * The session is still subject to MFA enrollment and CSRF origin checks.
   * Use a generic failure for unknown credentials and non-admin users.
   */
  @StableHttpOperation('AuthController', 'adminSignIn', 'Authentication', RATE_LIMIT_POLICIES.auth)
  @Post('admin-login')
  @Version([VERSION_NEUTRAL, '1'])
  @UseGuards(AdminOriginGuard)
  @HttpCode(200)
  @ApiOkResponse({ schema: sessionSignInResponseSchema })
  async adminSignIn(
    @Body({ schema: signInSchema }) body: SignInInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.browserSignIn.signIn(body, request, response);
  }
}
