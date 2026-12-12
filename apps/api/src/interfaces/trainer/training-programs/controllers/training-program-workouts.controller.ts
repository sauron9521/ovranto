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
  Delete,
  Param,
  Patch,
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

import { trainingProgramVersionResponseSchema } from '#infra/openapi/response-contracts';

import {
  TrainingProgramsService,
  createTrainingProgramWorkoutSchema,
  duplicateTrainingProgramWorkoutSchema,
  type DuplicateTrainingProgramWorkoutDto,
  trainingProgramIdSchema,
  trainingProgramVersionIdSchema,
  trainingProgramWorkoutIdSchema,
  type CreateTrainingProgramWorkoutDto,
  type UpdateTrainingProgramWorkoutDto,
  updateTrainingProgramWorkoutSchema,
} from '#core/training-programs/public-api';

/** Manage workouts inside a training-program version without changing public route paths. */
@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramWorkoutsController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  // WORKOUTS INSIDE PROGRAM VERSION

  @StableHttpOperation('TrainingProgramWorkoutsController', 'createWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/:versionId/workouts')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  async createWorkout(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createTrainingProgramWorkoutSchema })
    body: CreateTrainingProgramWorkoutDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.createWorkout(actor, programId, versionId, body);
  }

  @StableHttpOperation('TrainingProgramWorkoutsController', 'duplicateWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/:versionId/workouts/:workoutId/duplicate')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  async duplicateWorkout(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema }) workoutId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: duplicateTrainingProgramWorkoutSchema })
    body: DuplicateTrainingProgramWorkoutDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.duplicateWorkout(
      actor,
      programId,
      versionId,
      workoutId,
      body,
    );
  }

  @StableHttpOperation('TrainingProgramWorkoutsController', 'updateWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':programId/versions/:versionId/workouts/:workoutId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async updateWorkout(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: updateTrainingProgramWorkoutSchema })
    body: UpdateTrainingProgramWorkoutDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.updateWorkout(actor, programId, versionId, workoutId, body);
  }

  @StableHttpOperation('TrainingProgramWorkoutsController', 'deleteWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':programId/versions/:versionId/workouts/:workoutId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async deleteWorkout(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.deleteWorkout(actor, programId, versionId, workoutId);
  }
}
