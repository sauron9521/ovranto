import { z } from 'zod';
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
