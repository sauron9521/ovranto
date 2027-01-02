import { MODULE_METADATA } from '@nestjs/common/constants';
import { expectTypeOf } from 'vitest';
import { AccountsModule } from '#core/accounts/accounts.module';
import { ExercisesModule } from '../exercises.module.js';
import { ExercisesRepository } from '../repositories/exercises.repository.js';
import { ExerciseTrainerAccessRepository } from '../repositories/exercise-trainer-access.repository.js';
import { ExercisesService } from '../services/exercises.service.js';
import { ExerciseTrainerAccessService } from '../services/exercise-trainer-access.service.js';
import { buildExerciseVisibilityWhere } from '../policies/exercise-access.policy.js';
import { workoutExerciseReferenceSelect } from '../selects/exercise.select.js';
import { exerciseIdSchema } from '../dto/exercise.schemas.js';
import { createExerciseSchema, createGlobalExerciseSchema } from '../dto/create-exercise.dto.js';
import { updateExerciseSchema, updateGlobalExerciseSchema } from '../dto/update-exercise.dto.js';
import { queryExercisesSchema } from '../dto/query-exercises.dto.js';
import {
  exerciseTrainerAccessIdSchema,
  grantExerciseTrainerAccessSchema,
} from '../dto/exercise-trainer-access.dto.js';
import type { ExerciseActor, ExerciseAccessContext } from '../types/exercise.types.js';
import * as publicApi from '../public-api.js';
import { WORKOUT_EXERCISE_READER } from '../types/workout-exercise-reader.contract.js';
import { TRAINING_PROGRAM_EXERCISE_READER } from '../types/training-program-exercise-reader.contract.js';

describe('ExercisesModule public boundary', () => {
  it('registers no controllers and exports the services and narrow reader tokens', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, ExercisesModule)).toEqual([AccountsModule]);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, ExercisesModule)).toEqual([]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, ExercisesModule)).toEqual([
      ExercisesRepository,
      ExercisesService,
      { provide: WORKOUT_EXERCISE_READER, useExisting: ExercisesService },
      { provide: TRAINING_PROGRAM_EXERCISE_READER, useExisting: ExercisesService },
      ExerciseTrainerAccessRepository,
      ExerciseTrainerAccessService,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, ExercisesModule)).toEqual([
      ExercisesService,
      ExerciseTrainerAccessService,
      WORKOUT_EXERCISE_READER,
      TRAINING_PROGRAM_EXERCISE_READER,
    ]);
  });

  it('preserves exact public identities including the transactional visibility predicate and projection', () => {
    const expected = {
      WORKOUT_EXERCISE_READER,
      TRAINING_PROGRAM_EXERCISE_READER,
      ExercisesService,
      ExerciseTrainerAccessService,
      buildExerciseVisibilityWhere,
      workoutExerciseReferenceSelect,
      exerciseIdSchema,
      createExerciseSchema,
      createGlobalExerciseSchema,
      updateExerciseSchema,
      updateGlobalExerciseSchema,
      queryExercisesSchema,
      exerciseTrainerAccessIdSchema,
      grantExerciseTrainerAccessSchema,
    };
    expect(Object.keys(publicApi).sort()).toEqual(Object.keys(expected).sort());
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      expect(publicApi[key]).toBe(expected[key]);
    }
    type Reader = publicApi.WorkoutExerciseReader;
    expectTypeOf<keyof Reader>().toEqualTypeOf<'findAvailableForWorkout'>();
    expectTypeOf<ExercisesService>().toExtend<Reader>();
    type ProgramReader = publicApi.TrainingProgramExerciseReader;
    expectTypeOf<keyof ProgramReader>().toEqualTypeOf<'findAvailableForTrainingProgram'>();
    expectTypeOf<ExercisesService>().toExtend<ProgramReader>();
    expectTypeOf<publicApi.ExerciseActor>().toEqualTypeOf<ExerciseActor>();
    expectTypeOf<publicApi.ExerciseAccessContext>().toEqualTypeOf<ExerciseAccessContext>();
  });

  it('preserves strict inputs without accepting a client-controlled owner or access context', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const body = {
      name: 'Bench press',
      muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
      creationScope: 'ATHLETE',
    };
    expect(publicApi.createExerciseSchema.safeParse(body).success).toBe(true);
    expect(publicApi.createExerciseSchema.safeParse({ ...body, createdById: id }).success).toBe(
      false,
    );
    expect(
      publicApi.updateExerciseSchema.safeParse({ name: 'Bench press', createdById: id }).success,
    ).toBe(false);
    expect(publicApi.queryExercisesSchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(publicApi.queryExercisesSchema.safeParse({ activeTrainerIds: [id] }).success).toBe(
      false,
    );
    expect(publicApi.grantExerciseTrainerAccessSchema.parse({ trainerId: id })).toEqual({
      trainerId: id,
    });
    expect(
      publicApi.grantExerciseTrainerAccessSchema.safeParse({ trainerId: id, athleteId: id })
        .success,
    ).toBe(false);
  });
});
