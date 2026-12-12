import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import {
  Controller,
  ForbiddenException,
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

import { AssignmentCompletionAuthorizationPolicy } from '../policies/assignment-completion-authorization.policy.js';

@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class AthleteTrainingProgramAssignmentsController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation(
    'TrainingProgramAssignmentsController',
    'completeAssignment',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post('assignments/:assignmentId/complete')
  @ApiOkResponse({ schema: trainingAssignmentResponseSchema })
  @HttpCode(HttpStatus.OK)
  async completeAssignment(
    @Param('assignmentId', {
      schema: trainingProgramAssignmentIdSchema,
    })
    assignmentId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    if (principal?.realm !== 'ordinary') {
      throw new ForbiddenException('Only active participants can access program assignments');
    }
    await this.authorization.authorize(
      AssignmentCompletionAuthorizationPolicy,
      'requireCompletePersonalAssignment',
      principal,
    );
    const actor: TrainingProgramActor = { id: principal.id, role: principal.role };
    return this.trainingProgramsService.completeAssignment(assignmentId, actor);
  }
}
