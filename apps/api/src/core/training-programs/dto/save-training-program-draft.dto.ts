import { z } from 'zod';
import { createTrainingProgramWorkoutSchema } from './create-training-program-workout.dto.js';
import { createTrainingProgramSetSchema } from './create-training-program-set.dto.js';
import { addTrainingProgramExerciseSchema } from './add-training-program-exercise.dto.js';
import { duplicateTrainingProgramWorkoutSchema } from './duplicate-training-program-workout.dto.js';
import { reorderTrainingProgramExercisesSchema } from './reorder-training-program-exercises.dto.js';
import { reorderTrainingProgramSetsSchema } from './reorder-training-program-sets.dto.js';
import { updateTrainingProgramDraftSchema } from './update-training-program-draft.dto.js';
import { updateTrainingProgramExerciseSchema } from './update-training-program-exercise.dto.js';
import { updateTrainingProgramSetSchema } from './update-training-program-set.dto.js';
import {
  trainingProgramWorkoutIdSchema,
  trainingProgramExerciseIdSchema,
  trainingProgramSetIdSchema,
  trainingProgramTitleSchema,
  trainingProgramNotesSchema,
} from './training-program.schemas.js';

const newRowId = z.uuidv4().regex(/^[a-f0-9-]+$/);
const workoutRef = { workoutId: trainingProgramWorkoutIdSchema };
const exerciseRef = { ...workoutRef, exerciseId: trainingProgramExerciseIdSchema };
const setRef = { ...exerciseRef, setId: trainingProgramSetIdSchema };

const workoutChanges = z
  .strictObject({
    title: trainingProgramTitleSchema.optional(),
    notes: trainingProgramNotesSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field must be provided',
  });

export const saveTrainingProgramDraftSchema = z.strictObject({
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  changes: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('metadata'), values: updateTrainingProgramDraftSchema }),
        z.strictObject({
          kind: z.literal('create-workout'),
          workoutId: newRowId,
          values: createTrainingProgramWorkoutSchema,
        }),
        z.strictObject({
          kind: z.literal('move-workout'),
          ...workoutRef,
          values: duplicateTrainingProgramWorkoutSchema,
        }),
        z.strictObject({ kind: z.literal('delete-workout'), ...workoutRef }),
        z.strictObject({
          kind: z.literal('create-exercise'),
          ...workoutRef,
          exerciseId: newRowId,
          values: addTrainingProgramExerciseSchema,
        }),
        z.strictObject({ kind: z.literal('delete-exercise'), ...exerciseRef }),
        z.strictObject({
          kind: z.literal('reorder-exercises'),
          ...workoutRef,
          values: reorderTrainingProgramExercisesSchema,
        }),
        z.strictObject({
          kind: z.literal('create-set'),
          ...exerciseRef,
          setId: newRowId,
          values: createTrainingProgramSetSchema,
        }),
        z.strictObject({ kind: z.literal('delete-set'), ...setRef }),
        z.strictObject({
          kind: z.literal('reorder-sets'),
          ...exerciseRef,
          values: reorderTrainingProgramSetsSchema,
        }),

        z.strictObject({
          kind: z.literal('workout'),
          workoutId: trainingProgramWorkoutIdSchema,
          values: workoutChanges,
        }),
        z.strictObject({
          kind: z.literal('exercise'),
          workoutId: trainingProgramWorkoutIdSchema,
          exerciseId: trainingProgramExerciseIdSchema,
          values: updateTrainingProgramExerciseSchema,
        }),
        z.strictObject({
          kind: z.literal('set'),
          workoutId: trainingProgramWorkoutIdSchema,
          exerciseId: trainingProgramExerciseIdSchema,
          setId: trainingProgramSetIdSchema,
          values: updateTrainingProgramSetSchema,
        }),
      ]),
    )
    .min(1)
    .max(50),
});

export type SaveTrainingProgramDraftDto = z.infer<typeof saveTrainingProgramDraftSchema>;
