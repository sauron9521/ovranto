import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, AuthorizationService, Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  ForbiddenException,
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

import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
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
  constructor(
    private readonly service: TrainerReviewService,
    private readonly authorization: AuthorizationService,
  ) {}

  // Preserve validation before permission checks on mutations. The service
  // and serializable repository transaction remain authoritative.
  private async authorizeDecision(principal: HttpAuthorizationPrincipal | null): Promise<Reviewer> {
    if (principal?.realm !== 'admin') {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    await this.authorization.authorize(
      TrainerReviewAuthorizationPolicy,
      'requireDecide',
      principal,
    );
    return { id: principal.id, role: principal.role };
  }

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

  @AuthorizeAfterValidation('admin')
  @Post(':id/approve')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_approve', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationAdminResponseSchema })
  async approve(
    @Param('id', { schema: trainerReviewApplicationIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: trainerReviewDecisionSchema }) body: TrainerReviewDecision,
  ) {
    const reviewer = await this.authorizeDecision(principal);
    return this.service.decide(id, reviewer, 'APPROVE', body);
  }

  @AuthorizeAfterValidation('admin')
  @Post(':id/reject')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_reject', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationAdminResponseSchema })
  async reject(
    @Param('id', { schema: trainerReviewApplicationIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: trainerReviewDecisionSchema }) body: TrainerReviewDecision,
  ) {
    const reviewer = await this.authorizeDecision(principal);
    return this.service.decide(id, reviewer, 'REJECT', body);
  }

  @AuthorizeAfterValidation('admin')
  @Post(':id/revoke')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerReviewController_revoke', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationAdminResponseSchema })
  async revoke(
    @Param('id', { schema: trainerReviewApplicationIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: trainerReviewDecisionSchema }) body: TrainerReviewDecision,
  ) {
    const reviewer = await this.authorizeDecision(principal);
    return this.service.decide(id, reviewer, 'REVOKE', body);
  }
}
