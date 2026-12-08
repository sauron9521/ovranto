import { Public } from '@nestjs/authentication';
import {
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiCookieAuth, ApiNoContentResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';

export type AdminBrowserRevokeAll = (
  request: Pick<Request, 'headers' | 'method'>,
  response: Pick<Response, 'append'>,
) => Promise<boolean>;

/** Replacement route for the Admin controller that selects persisted session authority. */
export abstract class AdminBrowserRevokeAllEndpoint {
  constructor(private readonly revokeAll: AdminBrowserRevokeAll) {}

  // The selected command authenticates the cookie in the revocation transaction.
  @Public()
  @StableHttpOperation('SessionsController', 'revokeAdminSessions', 'Sessions')
  @Post('admin-sessions/revoke-all')
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(204)
  @AdminCookieRoute()
  @UseGuards(AdminOriginGuard)
  @UseInterceptors(AuthNoStoreInterceptor)
  @ApiCookieAuth('adminSessionCookie')
  @ApiNoContentResponse()
  async revokeAdminSessions(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    if (!(await this.revokeAll(request, response))) {
      throw new UnauthorizedException();
    }
  }
}
