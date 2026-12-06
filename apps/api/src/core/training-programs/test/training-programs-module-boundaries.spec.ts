import { MODULE_METADATA } from '@nestjs/common/constants';
import { expectTypeOf } from 'vitest';
import { TrainingProgramsModule } from '../training-programs.module.js';
import { ExercisesModule } from '#core/exercises/exercises.module';
import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';
import { AccountsModule } from '#core/accounts/accounts.module';
import { saveTrainingProgramDraftSchema } from '../dto/save-training-program-draft.dto.js';
import { publishReviewedVersionSchema } from '../dto/publish-reviewed-version.dto.js';
import * as publicApi from '../public-api.js';
import {
  addTrainingProgramExerciseSchema,
  type AddTrainingProgramExerciseDto,
} from '../dto/add-training-program-exercise.dto.js';
import {
  cancelTrainingProgramAssignmentSchema,
  type CancelTrainingProgramAssignmentDto,
} from '../dto/cancel-training-program-assignment.dto.js';
import {
  createTrainingProgramAssignmentSchema,
  type CreateTrainingProgramAssignmentDto,
} from '../dto/create-training-program-assignment.dto.js';
import {
  createTrainingProgramSetSchema,
  type CreateTrainingProgramSetDto,
} from '../dto/create-training-program-set.dto.js';
import {
  createTrainingProgramWorkoutSchema,
  type CreateTrainingProgramWorkoutDto,
} from '../dto/create-training-program-workout.dto.js';
import {
  createTrainingProgramSchema,
  type CreateTrainingProgramDto,
} from '../dto/create-training-program.dto.js';
import { duplicateTrainingProgramWorkoutSchema } from '../dto/duplicate-training-program-workout.dto.js';
import {
  queryPublishedTrainingProgramVersionsSchema,
  type QueryPublishedTrainingProgramVersionsDto,
} from '../dto/query-published-training-program-versions.dto.js';
import {
  queryTrainingProgramAssignmentsSchema,
  type QueryTrainingProgramAssignmentsDto,
} from '../dto/query-training-program-assignments.dto.js';
import {
  queryTrainingProgramsSchema,
  type QueryTrainingProgramsDto,
} from '../dto/query-training-programs.dto.js';
import {
  reorderTrainingProgramExercisesSchema,
  type ReorderTrainingProgramExercisesDto,
} from '../dto/reorder-training-program-exercises.dto.js';
import {
  reorderTrainingProgramSetsSchema,
  type ReorderTrainingProgramSetsDto,
} from '../dto/reorder-training-program-sets.dto.js';
import {
  trainingProgramAssignmentIdSchema,
  trainingProgramExerciseIdSchema,
  trainingProgramIdSchema,
  trainingProgramSetIdSchema,
  trainingProgramVersionIdSchema,
  trainingProgramWorkoutIdSchema,
} from '../dto/training-program.schemas.js';
import {
  type UpdateTrainingProgramDraftDto,
  updateTrainingProgramDraftSchema,
} from '../dto/update-training-program-draft.dto.js';
import {
  type UpdateTrainingProgramExerciseDto,
  updateTrainingProgramExerciseSchema,
} from '../dto/update-training-program-exercise.dto.js';
import {
  type UpdateTrainingProgramSetDto,
  updateTrainingProgramSetSchema,
} from '../dto/update-training-program-set.dto.js';
import {
  type UpdateTrainingProgramWorkoutDto,
  updateTrainingProgramWorkoutSchema,
} from '../dto/update-training-program-workout.dto.js';
import { TrainingProgramsService } from '../services/training-programs.service.js';
import { type TrainingProgramActor } from '../types/training-program.types.js';
describe('TrainingProgramsModule public boundary', () => {
  it('keeps the existing module imports and sole application-service export', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, TrainingProgramsModule)).toEqual([
      ExercisesModule,
      TrainerAthleteRelationshipsModule,
      AccountsModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, TrainingProgramsModule)).toEqual([
      TrainingProgramsService,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TrainingProgramsModule)).toEqual([]);
  });
  it('re-exports exactly the existing adapter contracts by identity', () => {
    const expected = {
      TrainingProgramsService,
      saveTrainingProgramDraftSchema,
      publishReviewedVersionSchema,
      addTrainingProgramExerciseSchema,
      cancelTrainingProgramAssignmentSchema,
      createTrainingProgramAssignmentSchema,
      createTrainingProgramSchema,
      createTrainingProgramSetSchema,
      createTrainingProgramWorkoutSchema,
      duplicateTrainingProgramWorkoutSchema,
      queryPublishedTrainingProgramVersionsSchema,
      queryTrainingProgramAssignmentsSchema,
      queryTrainingProgramsSchema,
      reorderTrainingProgramExercisesSchema,
      reorderTrainingProgramSetsSchema,
      trainingProgramAssignmentIdSchema,
      trainingProgramExerciseIdSchema,
      trainingProgramIdSchema,
      trainingProgramSetIdSchema,
      trainingProgramVersionIdSchema,
      trainingProgramWorkoutIdSchema,
      updateTrainingProgramDraftSchema,
      updateTrainingProgramExerciseSchema,
      updateTrainingProgramSetSchema,
      updateTrainingProgramWorkoutSchema,
    };
    expect(Object.keys(publicApi).sort()).toEqual(Object.keys(expected).sort());
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      expect(publicApi[key]).toBe(expected[key]);
    }
    expectTypeOf<publicApi.AddTrainingProgramExerciseDto>().toEqualTypeOf<AddTrainingProgramExerciseDto>();
    expectTypeOf<publicApi.CancelTrainingProgramAssignmentDto>().toEqualTypeOf<CancelTrainingProgramAssignmentDto>();
    expectTypeOf<publicApi.CreateTrainingProgramAssignmentDto>().toEqualTypeOf<CreateTrainingProgramAssignmentDto>();
    expectTypeOf<publicApi.CreateTrainingProgramDto>().toEqualTypeOf<CreateTrainingProgramDto>();
    expectTypeOf<publicApi.CreateTrainingProgramSetDto>().toEqualTypeOf<CreateTrainingProgramSetDto>();
    expectTypeOf<publicApi.CreateTrainingProgramWorkoutDto>().toEqualTypeOf<CreateTrainingProgramWorkoutDto>();
    expectTypeOf<publicApi.QueryPublishedTrainingProgramVersionsDto>().toEqualTypeOf<QueryPublishedTrainingProgramVersionsDto>();
    expectTypeOf<publicApi.QueryTrainingProgramAssignmentsDto>().toEqualTypeOf<QueryTrainingProgramAssignmentsDto>();
    expectTypeOf<publicApi.QueryTrainingProgramsDto>().toEqualTypeOf<QueryTrainingProgramsDto>();
    expectTypeOf<publicApi.ReorderTrainingProgramExercisesDto>().toEqualTypeOf<ReorderTrainingProgramExercisesDto>();
    expectTypeOf<publicApi.ReorderTrainingProgramSetsDto>().toEqualTypeOf<ReorderTrainingProgramSetsDto>();
    expectTypeOf<publicApi.TrainingProgramActor>().toEqualTypeOf<TrainingProgramActor>();
    expectTypeOf<publicApi.UpdateTrainingProgramDraftDto>().toEqualTypeOf<UpdateTrainingProgramDraftDto>();
    expectTypeOf<publicApi.UpdateTrainingProgramExerciseDto>().toEqualTypeOf<UpdateTrainingProgramExerciseDto>();
    expectTypeOf<publicApi.UpdateTrainingProgramSetDto>().toEqualTypeOf<UpdateTrainingProgramSetDto>();
    expectTypeOf<publicApi.UpdateTrainingProgramWorkoutDto>().toEqualTypeOf<UpdateTrainingProgramWorkoutDto>();
  });
  it('retains strict actor-independent input validation', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(publicApi.createTrainingProgramSchema.safeParse({ title: 'Program' }).success).toBe(
      true,
    );
    expect(
      publicApi.createTrainingProgramSchema.safeParse({ title: 'Program', trainerId: id }).success,
    ).toBe(false);
    expect(publicApi.createTrainingProgramAssignmentSchema.parse({ trainerAthleteId: id })).toEqual(
      { trainerAthleteId: id },
    );
    expect(
      publicApi.createTrainingProgramAssignmentSchema.safeParse({
        trainerAthleteId: id,
        athleteId: id,
      }).success,
    ).toBe(false);
    expect(publicApi.queryTrainingProgramAssignmentsSchema.parse({})).toEqual({
      page: 1,
      limit: 20,
    });
    expect(publicApi.queryTrainingProgramAssignmentsSchema.safeParse({ actorId: id }).success).toBe(
      false,
    );
  });
});
