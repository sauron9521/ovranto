import { z } from 'zod';

import {
  exerciseTypeSchema,
  exerciseVisibilitySchema,
  exerciseMuscleGroupSchema,
  exerciseEquipmentSchema,
} from './exercise.schemas.js';

export const createExerciseSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),

  description: z.string().trim().max(5000).optional(),

  instructions: z.string().trim().max(10000).optional(),

  exerciseType: exerciseTypeSchema.default('STRENGTH'),

  visibility: exerciseVisibilitySchema.optional(),

  // Optional explicit purpose for accounts with both Athlete and Trainer capabilities.
  creationScope: z.enum(['ATHLETE', 'TRAINER']).optional(),

  muscleGroups: z.array(exerciseMuscleGroupSchema).min(1).max(10),

  equipment: z.array(exerciseEquipmentSchema).max(20).default([]),
});

export type CreateExerciseDto = z.infer<typeof createExerciseSchema>;

/** GLOBAL catalog payload: no client-selectable scope or private visibility. */
export const createGlobalExerciseSchema = createExerciseSchema.omit({
  visibility: true,
  creationScope: true,
});
export type CreateGlobalExerciseDto = z.infer<typeof createGlobalExerciseSchema>;
