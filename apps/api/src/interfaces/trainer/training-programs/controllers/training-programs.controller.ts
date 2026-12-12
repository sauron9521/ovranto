import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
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

import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { authorizeTrainerProgram } from '../policies/trainer-program-authorization.policy.js';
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
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramsController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  // PROGRAMS

  @StableHttpOperation('TrainingProgramsController', 'create', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post()
  @ApiCreatedResponse({ schema: trainingProgramResponseSchema })
  async create(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createTrainingProgramSchema })
    body: CreateTrainingProgramDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.create(actor, body);
  }

  @StableHttpOperation(
    'TrainingProgramsController',
    'findMany',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get()
  @ApiOkResponse({ schema: trainingProgramListResponseSchema })
  async findMany(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: queryTrainingProgramsSchema })
    query: QueryTrainingProgramsDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.findMany(actor, query);
  }

  @StableHttpOperation(
    'TrainingProgramsController',
    'findOne',
    'Training Programs',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':programId')
  @ApiOkResponse({ schema: trainingProgramResponseSchema })
  async findOne(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.findOne(programId, actor);
  }

  @StableHttpOperation('TrainingProgramsController', 'archive', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':programId')
  @ApiOkResponse({ schema: trainingProgramResponseSchema })
  async archive(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.archive(programId, actor);
  }
}
