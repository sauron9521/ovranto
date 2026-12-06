import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';

import { Authenticate, CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import {
  trainingProgramResponseSchema,
  trainingProgramListResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  TrainingProgramsService,
  createTrainingProgramSchema,
  queryTrainingProgramsSchema,
  trainingProgramIdSchema,
  type CreateTrainingProgramDto,
  type QueryTrainingProgramsDto,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramsController {
  constructor(private readonly trainingProgramsService: TrainingProgramsService) {}

  // PROGRAMS

  @StableHttpOperation('TrainingProgramsController', 'create', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post()
  @ApiCreatedResponse({ schema: trainingProgramResponseSchema })
  create(
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: createTrainingProgramSchema })
    body: CreateTrainingProgramDto,
  ) {
    return this.trainingProgramsService.create(actor, body);
  }

  @StableHttpOperation(
    'TrainingProgramsController',
    'findMany',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get()
  @ApiOkResponse({ schema: trainingProgramListResponseSchema })
  findMany(
    @CurrentUser() actor: TrainingProgramActor,
    @Query({ schema: queryTrainingProgramsSchema })
    query: QueryTrainingProgramsDto,
  ) {
    return this.trainingProgramsService.findMany(actor, query);
  }

  @StableHttpOperation(
    'TrainingProgramsController',
    'findOne',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':programId')
  @ApiOkResponse({ schema: trainingProgramResponseSchema })
  findOne(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.findOne(programId, actor);
  }

  @StableHttpOperation('TrainingProgramsController', 'archive', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Delete(':programId')
  @ApiOkResponse({ schema: trainingProgramResponseSchema })
  archive(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.archive(programId, actor);
  }
}
