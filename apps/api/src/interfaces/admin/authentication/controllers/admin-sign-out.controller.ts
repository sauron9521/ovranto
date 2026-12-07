import { Public } from '@nestjs/authentication';
import {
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
import { ApiNoContentResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';
import {
  ADMIN_BROWSER_SIGN_OUT,
  type AdminBrowserSignOut,
} from '../admin-browser-sign-out.provider.js';

@UseInterceptors(AuthNoStoreInterceptor)
@Controller('auth')
export class AdminSignOutController {
  constructor(
    @Inject(ADMIN_BROWSER_SIGN_OUT) private readonly signOutInBrowser: AdminBrowserSignOut,
  ) {}

  /** Public to let a pending MFA admin session be cleared safely. */
  @Public()
  @StableHttpOperation('SessionsController', 'adminSignOut', 'Sessions')
  @Post('admin-sign-out')
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(204)
  @UseGuards(AdminOriginGuard)
  @ApiNoContentResponse()
  async adminSignOut(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.signOutInBrowser(request, response);
  }
}
