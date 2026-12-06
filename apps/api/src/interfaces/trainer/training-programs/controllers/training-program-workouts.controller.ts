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
  createTrainingProgramWorkoutSchema,
  duplicateTrainingProgramWorkoutSchema,
  type DuplicateTrainingProgramWorkoutDto,
  trainingProgramIdSchema,
  trainingProgramVersionIdSchema,
  trainingProgramWorkoutIdSchema,
  type CreateTrainingProgramWorkoutDto,
  type TrainingProgramActor,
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
  constructor(private readonly trainingProgramsService: TrainingProgramsService) {}

  // WORKOUTS INSIDE PROGRAM VERSION

  @StableHttpOperation('TrainingProgramWorkoutsController', 'createWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/:versionId/workouts')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  createWorkout(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: createTrainingProgramWorkoutSchema })
    body: CreateTrainingProgramWorkoutDto,
  ) {
    return this.trainingProgramsService.createWorkout(actor, programId, versionId, body);
  }

  @StableHttpOperation('TrainingProgramWorkoutsController', 'duplicateWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':programId/versions/:versionId/workouts/:workoutId/duplicate')
  @ApiCreatedResponse({ schema: trainingProgramVersionResponseSchema })
  duplicateWorkout(
    @Param('programId', { schema: trainingProgramIdSchema }) programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema }) versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema }) workoutId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: duplicateTrainingProgramWorkoutSchema })
    body: DuplicateTrainingProgramWorkoutDto,
  ) {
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
  @Patch(':programId/versions/:versionId/workouts/:workoutId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  updateWorkout(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentUser() actor: TrainingProgramActor,
    @Body({ schema: updateTrainingProgramWorkoutSchema })
    body: UpdateTrainingProgramWorkoutDto,
  ) {
    return this.trainingProgramsService.updateWorkout(actor, programId, versionId, workoutId, body);
  }

  @StableHttpOperation('TrainingProgramWorkoutsController', 'deleteWorkout', 'Training Programs')
  @Version([VERSION_NEUTRAL, '1'])
  @Delete(':programId/versions/:versionId/workouts/:workoutId')
  @ApiOkResponse({ schema: trainingProgramVersionResponseSchema })
  deleteWorkout(
    @Param('programId', { schema: trainingProgramIdSchema })
    programId: string,
    @Param('versionId', { schema: trainingProgramVersionIdSchema })
    versionId: string,
    @Param('workoutId', { schema: trainingProgramWorkoutIdSchema })
    workoutId: string,
    @CurrentUser() actor: TrainingProgramActor,
  ) {
    return this.trainingProgramsService.deleteWorkout(actor, programId, versionId, workoutId);
  }
}
