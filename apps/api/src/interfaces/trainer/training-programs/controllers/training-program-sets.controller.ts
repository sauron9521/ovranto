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
  createTrainingProgramSetSchema,
  reorderTrainingProgramSetsSchema,
  trainingProgramExerciseIdSchema,
  trainingProgramIdSchema,
  trainingProgramSetIdSchema,
  trainingProgramVersionIdSchema,
  trainingProgramWorkoutIdSchema,
  type CreateTrainingProgramSetDto,
  type ReorderTrainingProgramSetsDto,
  type TrainingProgramActor,
  type UpdateTrainingProgramSetDto,
  updateTrainingProgramSetSchema,
} from '#core/training-programs/public-api';

/** Manage sets inside training-program exercises without changing existing routes. */
@ApiTags('Training Programs')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('training-programs')
@Authenticate()
export class TrainingProgramSetsController {
  constructor(private readonly trainingProgramsService: TrainingProgramsService) {}

  // SETS INSIDE PROGRAM EXERCISE

  @StableHttpOperation('TrainingProgramSetsController', 'addSet', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId/sets')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  addSet(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: createTrainingProgramSetSchema })
    body: CreateTrainingProgramSetDto,
  ) {
    return this.trainingProgramsService.addSet(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
      body,
    );
  }

  @StableHttpOperation('TrainingProgramSetsController', 'reorderSets', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId/sets/reorder')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  reorderSets(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: reorderTrainingProgramSetsSchema })
    body: ReorderTrainingProgramSetsDto,
  ) {
    return this.trainingProgramsService.reorderSets(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
      body,
    );
  }

  @StableHttpOperation('TrainingProgramSetsController', 'updateSet', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId/sets/:setId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  updateSet(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @Param('setId', { schema: trainingProgramSetIdSchema })
    setId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: updateTrainingProgramSetSchema })
    body: UpdateTrainingProgramSetDto,
  ) {
    return this.trainingProgramsService.updateSet(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
      setId,
      body,
    );
  }

  @StableHttpOperation('TrainingProgramSetsController', 'removeSet', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Delete(':programId/versions/:versionId/workouts/:workoutId/exercises/:exerciseId/sets/:setId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  removeSet(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @Param('exerciseId', { schema: trainingProgramExerciseIdSchema })
    exerciseId: string,
    @Param('setId', { schema: trainingProgramSetIdSchema })
    setId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.removeSet(
      actor,
      programId,
      versionId,
      workoutId,
      exerciseId,
      setId,
    );
  }
}
