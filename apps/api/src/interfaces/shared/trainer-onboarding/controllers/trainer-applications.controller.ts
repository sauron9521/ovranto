import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { authorizeApplicantOwner } from '../policies/applicant-owner-authorization.policy.js';
import { Body, Controller, Get, Patch, Post, Version, VERSION_NEUTRAL } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  nullable,
  objectSchema,
  trainerApplicationOwnResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  trainerApplicationInputSchema,
  type TrainerApplicationInput,
  TrainerApplicationsService,
} from '#core/trainer-onboarding/public-api';

@ApiTags('Trainer applications')
@ApiBearerAuth('accessToken')
@ApiCookieAuth('sessionCookie')
@Controller('trainer-applications')
@Authenticate()
export class TrainerApplicationsController {
  constructor(
    private readonly service: TrainerApplicationsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @AuthorizeAfterValidation('ordinary-owner')
  @Get('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerApplicationsController_findMine', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({
    schema: objectSchema({ application: nullable(trainerApplicationOwnResponseSchema) }),
  })
  async findMine(@CurrentUser('id') authenticatedId: string) {
    const ownerId = await authorizeApplicantOwner(this.authorization, authenticatedId);
    return { application: await this.service.findMine(ownerId) };
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerApplicationsController_submit', summary: undefined })
  @RateLimit('auth')
  @ApiCreatedResponse({ schema: trainerApplicationOwnResponseSchema })
  async submit(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: trainerApplicationInputSchema }) input: TrainerApplicationInput,
  ) {
    const ownerId = await authorizeApplicantOwner(this.authorization, authenticatedId);
    return this.service.submit(ownerId, input);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Patch('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerApplicationsController_updateMine', summary: undefined })
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationOwnResponseSchema })
  async updateMine(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: trainerApplicationInputSchema }) input: TrainerApplicationInput,
  ) {
    const ownerId = await authorizeApplicantOwner(this.authorization, authenticatedId);
    return this.service.updateMine(ownerId, input);
  }
}
