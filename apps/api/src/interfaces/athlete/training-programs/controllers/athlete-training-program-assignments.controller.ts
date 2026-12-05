import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { trainingAssignmentResponseSchema } from '#infra/openapi/response-contracts';

import {
  TrainingProgramsService,
  trainingProgramAssignmentIdSchema,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class AthleteTrainingProgramAssignmentsController {
  constructor(private readonly trainingProgramsService: TrainingProgramsService) {}

  @StableHttpOperation(
    'TrainingProgramAssignmentsController',
    'completeAssignment',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Post('assignments/:assignmentId/complete')
  @ApiOkResponse({ schema: trainingAssignmentResponseSchema })
  @HttpCode(HttpStatus.OK)
  completeAssignment(
    @Param('assignmentId', {
      schema: trainingProgramAssignmentIdSchema,
    })
    assignmentId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.completeAssignment(assignmentId, actor);
  }
}
