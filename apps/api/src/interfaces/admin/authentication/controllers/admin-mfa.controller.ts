import { Public } from '@nestjs/authentication';
import {
  Body,
  Controller,
  Inject,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  UseInterceptors,
  Version,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';
import { sessionSignInResponseSchema } from '#infra/openapi/response-contracts';

import { ADMIN_BROWSER_TOTP, type AdminBrowserTotp } from '../admin-browser-totp.provider.js';

const adminTotpSchema = z.strictObject({
  code: z
    .string()
    .regex(/^[0-9]{6}$/)
    .meta({ writeOnly: true }),
});

/** Public pre-authentication proof; the cookie is not a principal. */
@Controller('auth')
export class AdminMfaController {
  constructor(@Inject(ADMIN_BROWSER_TOTP) private readonly complete: AdminBrowserTotp) {}

  // The pending cookie can identify a challenge before it can authorize Admin requests.
  @Public()
  @StableHttpOperation(
    'AdminMfaController',
    'confirmTotp',
    'Authentication',
    RATE_LIMIT_POLICIES.auth,
  )
  @Post('admin-mfa/totp')
  @Version('1')
  @HttpCode(200)
  @UseGuards(AdminOriginGuard)
  @UseInterceptors(AuthNoStoreInterceptor)
  @ApiCookieAuth('adminSessionCookie')
  @ApiOkResponse({ schema: sessionSignInResponseSchema })
  async confirmTotp(
    @Body({ schema: adminTotpSchema }) body: z.infer<typeof adminTotpSchema>,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ mfaRequired: boolean }> {
    const result = await this.complete(body.code, request, response);
    if (!result) throw new UnauthorizedException('Invalid administrative verification');
    return result;
  }
}
