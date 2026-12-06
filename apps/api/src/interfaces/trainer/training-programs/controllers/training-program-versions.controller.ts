import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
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
  type TrainingProgramActor,
  type UpdateTrainingProgramDraftDto,
  updateTrainingProgramDraftSchema,
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramVersionsController {
  constructor(private readonly trainingProgramsService: TrainingProgramsService) {}

  // VERSIONS

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findVersions',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':programId/versions')
  @ApiOkResponse({ schema: { type: 'array', items: trainingProgramVersionListItemSchema } })
  findVersions(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.findVersions(programId, actor);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findPublishedVersions',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':programId/published-versions')
  @ApiOkResponse({ schema: publishedTrainingProgramVersionsResponseSchema })
  findPublishedVersions(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Query({ schema: queryPublishedTrainingProgramVersionsSchema })
    query: QueryPublishedTrainingProgramVersionsDto,
  ) {
    return this.trainingProgramsService.findPublishedVersions(programId, actor, query);
  }

  @StableHttpOperation('TrainingProgramVersionsController', 'createNextDraft', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/drafts')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  createNextDraft(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.createNextDraft(programId, actor);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findVersion',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':programId/versions/:versionId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  findVersion(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.findVersion(programId, versionId, actor);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'updateDraftVersion',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':programId/versions/:versionId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  updateDraftVersion(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: updateTrainingProgramDraftSchema })
    body: UpdateTrainingProgramDraftDto,
  ) {
    return this.trainingProgramsService.updateDraftVersion(programId, versionId, actor, body);
  }

  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'findDraftContent',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':programId/versions/:versionId/draft-content')
  @ApiOkResponse({ schema: trainingProgramDraftContentResponseSchema })
  findDraftContent(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.findDraftContent(programId, versionId, actor);
  }

  @StableHttpOperation('TrainingProgramVersionsController', 'saveDraftContent', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':programId/versions/:versionId/draft-content')
  @ApiOkResponse({ schema: trainingProgramDraftContentResponseSchema })
  saveDraftContent(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: saveTrainingProgramDraftSchema }) body: SaveTrainingProgramDraftDto,
  ) {
    return this.trainingProgramsService.saveDraftContent(programId, versionId, actor, body);
  }

  @StableHttpOperation('TrainingProgramVersionsController', 'publishVersion', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/:versionId/publish')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  @HttpCode(HttpStatus.OK)
  publishVersion(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.publishVersion(programId, versionId, actor);
  }
  @StableHttpOperation(
    'TrainingProgramVersionsController',
    'publishReviewedVersion',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/:versionId/publish-reviewed')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  @HttpCode(HttpStatus.OK)
  publishReviewedVersion(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: publishReviewedVersionSchema }) body: PublishReviewedVersionDto,
  ) {
    return this.trainingProgramsService.publishReviewedVersion(
      programId,
      versionId,
      actor,
      body.expectedRevision,
    );
  }
}
