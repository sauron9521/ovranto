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
  addTrainingProgramExerciseSchema,
  reorderTrainingProgramExercisesSchema,
  trainingProgramExerciseIdSchema,
  trainingProgramIdSchema,
  trainingProgramVersionIdSchema,
  trainingProgramWorkoutIdSchema,
  type AddTrainingProgramExerciseDto,
  type ReorderTrainingProgramExercisesDto,
  type UpdateTrainingProgramExerciseDto,
  updateTrainingProgramExerciseSchema,
} from '#core/training-programs/public-api';

/** HTTP endpoints for managing exercises inside a training-program workout. */
@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramExercisesController {
  constructor(
    private readonly trainingProgramsService: TrainingProgramsService,
    private readonly authorization: AuthorizationService,
  ) {}

  // EXERCISES INSIDE WORKOUT

  @StableHttpOperation('TrainingProgramExercisesController', 'addExercise', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':programId/versions/:versionId/workouts/:workoutId/exercises')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  async addExercise(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: addTrainingProgramExerciseSchema })
    body: AddTrainingProgramExerciseDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.addExercise(actor, programId, versionId, workoutId, body);
  }

  @StableHttpOperation(
    'TrainingProgramExercisesController',
    'reorderExercises',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':programId/versions/:versionId/workouts/:workoutId/exercises/reorder')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async reorderExercises(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: reorderTrainingProgramExercisesSchema })
    body: ReorderTrainingProgramExercisesDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.reorderExercises(
      actor,
      programId,
      versionId,
      workoutId,
      body,
    );
  }

  @StableHttpOperation('TrainingProgramExercisesController', 'updateExercise', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async updateExercise(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: updateTrainingProgramExerciseSchema })
    body: UpdateTrainingProgramExerciseDto,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.updateExercise(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
      body,
    );
  }

  @StableHttpOperation('TrainingProgramExercisesController', 'removeExercise', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  async removeExercise(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeTrainerProgram(this.authorization, principal);
    return this.trainingProgramsService.removeExercise(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
    );
  }
}
