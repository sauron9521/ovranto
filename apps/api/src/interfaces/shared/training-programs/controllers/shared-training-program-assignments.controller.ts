import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { authorizeSharedAssignmentRead } from '../policies/shared-assignment-read-authorization.policy.js';
import { Controller, Get, Param, Query, Version, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import {
  trainingAssignmentListResponseSchema,
  trainingAssignmentPublicDetailsResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  TrainingProgramsService,
  queryTrainingProgramAssignmentsSchema,
  trainingProgramAssignmentIdSchema,
  type QueryTrainingProgramAssignmentsDto,
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class SharedTrainingProgramAssignmentsController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation(
    'TrainingProgramAssignmentsController',
    'findManyAssignments',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get('assignments')
  @ApiOkResponse({ schema: trainingAssignmentListResponseSchema })
  async findManyAssignments(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: queryTrainingProgramAssignmentsSchema })
    query: QueryTrainingProgramAssignmentsDto,
  ) {
    const actor = await authorizeSharedAssignmentRead(this.authorization, principal);
    return this.trainingProgramsService.findManyAssignments(actor, query);
  }

  @StableHttpOperation(
    'TrainingProgramAssignmentsController',
    'findOneAssignment',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get('assignments/:assignmentId')
  @ApiOkResponse({ schema: trainingAssignmentPublicDetailsResponseSchema })
  async findOneAssignment(
    @Param('assignmentId', {
      schema: trainingProgramAssignmentIdSchema,
    })
    assignmentId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeSharedAssignmentRead(this.authorization, principal);
    return this.trainingProgramsService.findOneAssignmentDetails(assignmentId, actor);
  }
}
