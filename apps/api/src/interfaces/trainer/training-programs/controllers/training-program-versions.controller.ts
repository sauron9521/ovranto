import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { authorizeTrainerProgram } from '../policies/trainer-program-authorization.policy.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';

import {
  publishedTrainingProgramVersionsResponseSchema,
  trainingProgramVersionResponseSchema,
  trainingProgramDraftContentResponseSchema,
  trainingProgramVersionListItemSchema,
} from '#infra/openapi/response-contracts';

import {
  TrainingProgramsService,
  publishReviewedVersionSchema,
  type PublishReviewedVersionDto,
  saveTrainingProgramDraftSchema,
  type SaveTrainingProgramDraftDto,
  queryPublishedTrainingProgramVersionsSchema,
  trainingProgramIdSchema,
  trainingProgramVersionIdSchema,
  type QueryPublishedTrainingProgramVersionsDto,
  type UpdateTrainingProgramDraftDto,
  updateTrainingProgramDraftSchema,
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramVersionsController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  // VERSIONS

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findVersions',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':programId/versions')
  @ApiOkResponse({ schema: { type: 'array', items: trainingProgramVersionListItemSchema } })
  async findVersions(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.findVersions(programId, actor);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findPublishedVersions',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':programId/published-versions')
  @ApiOkResponse({ schema: publishedTrainingProgramVersionsResponseSchema })
  async findPublishedVersions(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: queryPublishedTrainingProgramVersionsSchema })
    query: QueryPublishedTrainingProgramVersionsDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.findPublishedVersions(programId, actor, query);
  }

  @StableHttpOperation('TrainingProgramVersionsController', 'createNextDraft', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/drafts')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  async createNextDraft(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.createNextDraft(programId, actor);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findVersion',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':programId/versions/:versionId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async findVersion(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.findVersion(programId, versionId, actor);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'updateDraftVersion',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':programId/versions/:versionId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async updateDraftVersion(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: updateTrainingProgramDraftSchema })
    body: UpdateTrainingProgramDraftDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.updateDraftVersion(programId, versionId, actor, body);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findDraftContent',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':programId/versions/:versionId/draft-content')
  @ApiOkResponse({ schema: trainingProgramDraftContentResponseSchema })
  async findDraftContent(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.findDraftContent(programId, versionId, actor);
  }

  @StableHttpOperation('TrainingProgramVersionsController', 'saveDraftContent', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':programId/versions/:versionId/draft-content')
  @ApiOkResponse({ schema: trainingProgramDraftContentResponseSchema })
  async saveDraftContent(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: saveTrainingProgramDraftSchema }) body: SaveTrainingProgramDraftDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.saveDraftContent(programId, versionId, actor, body);
  }

  @StableHttpOperation('TrainingProgramVersionsController', 'publishVersion', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/:versionId/publish')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  @HttpCode(HttpStatus.OK)
  async publishVersion(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.publishVersion(programId, versionId, actor);
  }
  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'publishReviewedVersion',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/:versionId/publish-reviewed')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  @HttpCode(HttpStatus.OK)
  async publishReviewedVersion(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: publishReviewedVersionSchema }) body: PublishReviewedVersionDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.publishReviewedVersion(
      programId,
      versionId,
      actor,
      body.expectedRevision,
    );
  }
}
