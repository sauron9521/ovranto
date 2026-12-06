import { z } from 'zod';
import { workoutDateSchema } from './workout.schemas.js';

export const createWorkoutFromTemplateSchema = z.strictObject({
  templateId: z.string().uuid(),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  scheduledAt: workoutDateSchema.nullable().optional(),
});
export type CreateWorkoutFromTemplateInput = z.infer<typeof createWorkoutFromTemplateSchema>;
