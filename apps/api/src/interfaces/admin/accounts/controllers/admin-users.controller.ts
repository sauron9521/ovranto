import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  UseGuards,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';

import { AdminAuditLogger } from '#common/audit/admin-audit.logger';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import { AdminAccountsAuthorizationPolicy } from '../policies/admin-accounts-authorization.policy.js';
import {
  adminUserDetailResponseSchema,
  adminUserListResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  adminUsersQuerySchema,
  AdminUsersReadService,
  type AdminUsersQuery,
  type AdminUsersReadActor,
} from '#core/accounts/public-api';

@ApiTags('Admin users')
@ApiCookieAuth('adminSessionCookie')
@Controller('admin/users')
// Restrict privileged reads to live server-side cookies, not bearer JWTs.
// Only explicit admin-purpose sessions may read privileged directory data.
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard)
export class AdminUsersController {
  constructor(
    private readonly users: AdminUsersReadService,
    private readonly audit: AdminAuditLogger,
  ) {}

  /** Read-only and operator-scoped; does not grant account mutation permissions. */
  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminUsersController_list', summary: undefined })
  @UseGuards(AuthorizationGuard)
  @Can(AdminAccountsAuthorizationPolicy, 'requireReadAccounts')
  @RateLimit('read')
  @ApiOkResponse({ schema: adminUserListResponseSchema })
  async list(
    @Query({ schema: adminUsersQuerySchema }) query: AdminUsersQuery,
    @CurrentUser() actor: AdminUsersReadActor,
    @Req() request: Request,
  ) {
    const result = await this.users.listForAdmin(query, actor);
    this.audit.record(
      { permission: 'admin.accounts.read', actorId: actor.id, outcome: 'allowed' },
      request,
    );
    return result;
  }

  /** Never return soft-deleted users or return a profile's sensitive details. */
  @Get(':userId')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminUsersController_detail', summary: undefined })
  @UseGuards(AuthorizationGuard)
  @Can(AdminAccountsAuthorizationPolicy, 'requireReadAccounts')
  @RateLimit('read')
  @ApiOkResponse({ schema: adminUserDetailResponseSchema })
  @ApiNotFoundResponse({ description: 'Account not found or has been deleted.' })
  async detail(
    @Param('userId', { schema: z.uuid() }) userId: string,
    @CurrentUser() actor: AdminUsersReadActor,
    @Req() request: Request,
  ) {
    const user = await this.users.findForAdminDetails(userId, actor);
    if (!user) throw new NotFoundException('User not found');
    this.audit.record(
      { permission: 'admin.accounts.read', actorId: actor.id, outcome: 'allowed' },
      request,
    );
    return user;
  }
}
