import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  TrainerDashboardService,
  type TrainerAthleteActor,
  trainerAthleteIdSchema,
  trainerDashboardOverviewResponse,
  trainerClientProgressResponse,
} from '#core/trainer-athlete-relationships/public-api';

import { TrainerDashboardAuthorizationPolicy } from '../policies/trainer-dashboard-authorization.policy.js';

async function authorizeDashboard(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<TrainerAthleteActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Current trainer approval is required');
  }
  await authorization.authorize(
    TrainerDashboardAuthorizationPolicy,
    'requireReadDashboard',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

@ApiTags('Trainer Dashboard')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('trainer-dashboard')
@Authenticate()
export class TrainerDashboardController {
  constructor(
    private readonly dashboard: TrainerDashboardService,
    private readonly authorization: AuthorizationService,
  ) {}

  @AuthorizeAfterValidation('ordinary-strict')
  @Get('overview')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerDashboardController_overview', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: trainerDashboardOverviewResponse })
  async overview(@CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null) {
    const user = await authorizeDashboard(this.authorization, principal);
    return this.dashboard.overview(user);
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Get('clients/:relationId/progress')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerDashboardController_clientProgress', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: trainerClientProgressResponse })
  async clientProgress(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('relationId', { schema: trainerAthleteIdSchema }) relationId: string,
  ) {
    const user = await authorizeDashboard(this.authorization, principal);
    return this.dashboard.clientProgress(user, relationId);
  }
}
