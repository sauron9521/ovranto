import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import {
  Controller,
  Get,
  Req,
  ServiceUnavailableException,
  UseGuards,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';

import { AdminAuditLogger } from '#common/audit/admin-audit.logger';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import type { AdminUsersReadActor } from '#core/accounts/public-api';
import { AdminDashboardMetricsService } from '../../dashboard/admin-dashboard-metrics.service.js';
import { adminDashboardMetricsResponseSchema } from '../../dashboard/admin-dashboard-metrics.response.js';
import { AdminDashboardAuthorizationPolicy } from '../../dashboard/policies/admin-dashboard-authorization.policy.js';

@ApiTags('Admin dashboard')
@ApiCookieAuth('adminSessionCookie')
@Controller('admin/dashboard/metrics')
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard)
export class AdminDashboardMetricsController {
  constructor(
    private readonly metrics: AdminDashboardMetricsService,
    private readonly audit: AdminAuditLogger,
  ) {}

  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({
    operationId: 'AdminDashboardMetricsController_read',
    summary: 'Read bounded aggregate dashboard metrics',
  })
  @UseGuards(AuthorizationGuard)
  @Can(AdminDashboardAuthorizationPolicy, 'requireReadMetrics')
  @RateLimit('analytics')
  @ApiOkResponse({
    schema: z.toJSONSchema(adminDashboardMetricsResponseSchema, { target: 'openapi-3.0' }),
  } as Parameters<typeof ApiOkResponse>[0])
  async read(@CurrentUser() actor: AdminUsersReadActor, @Req() request: Request) {
    const parsed = adminDashboardMetricsResponseSchema.safeParse(await this.metrics.read(actor));
    if (!parsed.success) throw new ServiceUnavailableException('Dashboard metrics unavailable');
    this.audit.record(
      { permission: 'admin.metrics.read', actorId: actor.id, outcome: 'allowed' },
      request,
    );
    return parsed.data;
  }
}
