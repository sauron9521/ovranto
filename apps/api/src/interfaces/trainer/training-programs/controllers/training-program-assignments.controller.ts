import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { authorizeTrainerProgram } from '../policies/trainer-program-authorization.policy.js';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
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

import { trainingAssignmentResponseSchema } from '#infra/openapi/response-contracts';

import {
  TrainingProgramsService,
  cancelTrainingProgramAssignmentSchema,
  createTrainingProgramAssignmentSchema,
  trainingProgramAssignmentIdSchema,
  trainingProgramIdSchema,
  trainingProgramVersionIdSchema,
  type CancelTrainingProgramAssignmentDto,
  type CreateTrainingProgramAssignmentDto,
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainerTrainingProgramAssignmentsController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation(
    'TrainingProgramAssignmentsController',
    'cancelAssignment',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post('assignments/:assignmentId/cancel')
  @ApiOkResponse({ schema: trainingAssignmentResponseSchema })
  @HttpCode(HttpStatus.OK)
  async cancelAssignment(
    @Param('assignmentId', {
      schema: trainingProgramAssignmentIdSchema,
    })
    assignmentId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: cancelTrainingProgramAssignmentSchema })
    body: CancelTrainingProgramAssignmentDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.cancelAssignment(assignmentId, actor, body ?? {});
  }

  @StableHttpOperation(
    'TrainingProgramAssignmentsController',
    'assignVersionToAthlete',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/:versionId/assignments')
  @ApiCreatedResponse({ schema: trainingAssignmentResponseSchema })
  async assignVersionToAthlete(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createTrainingProgramAssignmentSchema })
    body: CreateTrainingProgramAssignmentDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.assignVersionToAthlete(actor, programId, versionId, body);
  }
}
