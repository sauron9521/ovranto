import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import {
  arraySchema,
  trainerApplicationAdminResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  trainerReviewApplicationIdSchema,
  trainerReviewDecisionSchema,
  type TrainerReviewDecision,
  TrainerReviewService,
  type Reviewer,
} from '#core/trainer-onboarding/public-api';

import { TrainerReviewAuthorizationPolicy } from '../policies/trainer-review-authorization.policy.js';

@ApiTags('Trainer moderation')
@ApiCookieAuth('adminSessionCookie')
@Controller('admin/trainer-applications')
// Privileged moderation must authenticate a live browser session, never JWT alone.
// Only explicit admin-purpose sessions may perform privileged moderation.
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard)
export class TrainerReviewController {
  constructor(private readonly service: TrainerReviewService) {}

  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_findPending', summary: undefined })
  @UseGuards(AuthorizationGuard)
  @Can(TrainerReviewAuthorizationPolicy, 'requireReadPending')
  @RateLimit('read')
  @ApiOkResponse({ schema: arraySchema(trainerApplicationAdminResponseSchema) })
  findPending(@CurrentUser() reviewer: Reviewer) {
    return this.service.findPending(reviewer);
  }

  @Post(':id/approve')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_approve', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationAdminResponseSchema })
  approve(
    @Param('id', { schema: trainerReviewApplicationIdSchema }) id: string,
    @CurrentUser() reviewer: Reviewer,
    @Body({ schema: trainerReviewDecisionSchema }) body: TrainerReviewDecision,
  ) {
    return this.service.decide(id, reviewer, 'APPROVE', body);
  }

  @Post(':id/reject')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_reject', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationAdminResponseSchema })
  reject(
    @Param('id', { schema: trainerReviewApplicationIdSchema }) id: string,
    @CurrentUser() reviewer: Reviewer,
    @Body({ schema: trainerReviewDecisionSchema }) body: TrainerReviewDecision,
  ) {
    return this.service.decide(id, reviewer, 'REJECT', body);
  }

  @Post(':id/revoke')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_revoke', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationAdminResponseSchema })
  revoke(
    @Param('id', { schema: trainerReviewApplicationIdSchema }) id: string,
    @CurrentUser() reviewer: Reviewer,
    @Body({ schema: trainerReviewDecisionSchema }) body: TrainerReviewDecision,
  ) {
    return this.service.decide(id, reviewer, 'REVOKE', body);
  }
}
