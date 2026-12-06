import { z } from 'zod';
import { workoutDateSchema } from './workout.schemas.js';

export const createWorkoutFromSharedTemplateSchema = z.strictObject({
  shareId: z.string().uuid(),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  scheduledAt: workoutDateSchema.nullable().optional(),
});
export type CreateWorkoutFromSharedTemplateInput = z.infer<
  typeof createWorkoutFromSharedTemplateSchema
>;
