import { Public } from '@nestjs/authentication';
import {
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
  UseInterceptors,
  Version,
} from '@nestjs/common';
import { ApiCookieAuth, ApiNoContentResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';

export type AdminBrowserActivity = (
  request: Pick<Request, 'headers' | 'method'>,
) => Promise<boolean>;

/** Route implementation for a controller that selects the persisted Admin session command. */
export abstract class AdminBrowserActivityEndpoint {
  constructor(private readonly activity: AdminBrowserActivity) {}

  @Public()
  @Post('admin-session/activity')
  @Version('1')
  @HttpCode(204)
  @AdminCookieRoute()
  @UseGuards(AdminOriginGuard)
  @UseInterceptors(AuthNoStoreInterceptor)
  @ApiCookieAuth('adminSessionCookie')
  @ApiNoContentResponse()
  async recordAdminActivity(@Req() request: Request): Promise<void> {
    if (!(await this.activity(request))) {
      throw new UnauthorizedException();
    }
  }
}
