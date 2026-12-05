import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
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
  type TrainingProgramActor,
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
  constructor(private readonly trainingProgramsService: TrainingProgramsService) {}

  // EXERCISES INSIDE WORKOUT

  @StableHttpOperation('TrainingProgramExercisesController', 'addExercise', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/:versionId/workouts/:workoutId/exercises')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  addExercise(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: addTrainingProgramExerciseSchema })
    body: AddTrainingProgramExerciseDto,
  ) {
    return this.trainingProgramsService.addExercise(actor, programId, versionId, workoutId, body);
  }

  @StableHttpOperation(
    'TrainingProgramExercisesController',
    'reorderExercises',
    'Training Programs',
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':programId/versions/:versionId/workouts/:workoutId/exercises/reorder')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  reorderExercises(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: reorderTrainingProgramExercisesSchema })
    body: ReorderTrainingProgramExercisesDto,
  ) {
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
  @Patch(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  updateExercise(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: updateTrainingProgramExerciseSchema })
    body: UpdateTrainingProgramExerciseDto,
  ) {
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
  @Delete(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  removeExercise(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.removeExercise(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
    );
  }
}
