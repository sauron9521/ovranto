import { Public } from '@nestjs/authentication';
import {
  Get,
  Req,
  UnauthorizedException,
  UseGuards,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';
import { adminSessionResponseSchema } from '#infra/openapi/response-contracts';

export type AdminBrowserSessionRead = (
  request: Pick<Request, 'headers' | 'method'>,
) => Promise<{ userId: string } | null>;

/** Replacement route for a controller that selects persisted Admin session authority. */
export abstract class AdminBrowserSessionReadEndpoint {
  constructor(private readonly read: AdminBrowserSessionRead) {}

  // The selected reader verifies the exact Admin cookie against persisted authority.
  @Public()
  @StableHttpOperation('SessionsController', 'adminSession', 'Sessions')
  @Get('admin-session')
  @Version([VERSION_NEUTRAL, '1'])
  @AdminCookieRoute()
  @UseGuards(AdminOriginGuard)
  @UseInterceptors(AuthNoStoreInterceptor)
  @ApiCookieAuth('adminSessionCookie')
  @ApiOkResponse({ schema: adminSessionResponseSchema })
  async adminSession(@Req() request: Request): Promise<{ id: string; role: 'ADMIN' }> {
    const principal = await this.read(request);
    if (!principal) throw new UnauthorizedException();
    return { id: principal.userId, role: 'ADMIN' };
  }
}
