import { z } from 'zod';
import {
  trainingProgramDayNumberSchema,
  trainingProgramWeekNumberSchema,
} from './training-program.schemas.js';

export const duplicateTrainingProgramWorkoutSchema = z.strictObject({
  weekNumber: trainingProgramWeekNumberSchema,
  dayNumber: trainingProgramDayNumberSchema,
});

export type DuplicateTrainingProgramWorkoutDto = z.infer<
  typeof duplicateTrainingProgramWorkoutSchema
>;
