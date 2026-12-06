import { z } from 'zod';
import { templateFolderIdSchema, templateFolderListSchema } from './template-folder.dto.js';

export const workoutTemplateIdSchema = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const title = z.string().trim().min(2).max(120);
const notes = z.string().trim().max(5000).nullable().optional();
const set = z.strictObject({
  setType: z.enum(['WARMUP', 'WORKING', 'DROP_SET', 'AMRAP']).default('WORKING'),
  plannedReps: z.number().int().min(1).max(1000).nullable().optional(),
  plannedWeightKg: z.number().finite().min(0).max(999999.99).multipleOf(0.01).nullable().optional(),
  plannedDurationSeconds: z.number().int().min(1).max(604800).nullable().optional(),
  plannedDistanceMeters: z
    .number()
    .finite()
    .min(0)
    .max(99999999.99)
    .multipleOf(0.01)
    .nullable()
    .optional(),
  restSeconds: z.number().int().min(0).max(86400).nullable().optional(),
  targetRpe: z.number().finite().min(1).max(10).multipleOf(0.1).nullable().optional(),
  targetRir: z.number().int().min(0).max(10).nullable().optional(),
  notes,
});
const exercise = z.strictObject({
  exerciseId: z.string().uuid(),
  notes,
  sets: z.array(set).max(50),
});
const content = { title, notes, exercises: z.array(exercise).max(40) };
export const createWorkoutTemplateSchema = z.strictObject({
  ...content,
  folderId: templateFolderIdSchema.nullable().default(null),
});
export const updateWorkoutTemplateSchema = z.strictObject({
  ...content,
  expectedRevision: revision,
});
export const moveWorkoutTemplateSchema = z.strictObject({
  expectedRevision: revision,
  folderId: templateFolderIdSchema.nullable(),
});
export const cloneWorkoutTemplateSchema = z.strictObject({
  expectedRevision: revision,
  folderId: templateFolderIdSchema.nullable(),
  title,
});
export const archiveWorkoutTemplateSchema = z.strictObject({ expectedRevision: revision });
export const workoutTemplateListSchema = templateFolderListSchema.extend({
  folderId: templateFolderIdSchema.optional(),
});
export const reorderWorkoutTemplatesSchema = z.strictObject({
  folderId: templateFolderIdSchema.nullable(),
  expectedIds: z.array(workoutTemplateIdSchema).max(100),
  templateIds: z.array(workoutTemplateIdSchema).max(100),
});
export type CreateWorkoutTemplateDto = z.infer<typeof createWorkoutTemplateSchema>;
export type UpdateWorkoutTemplateDto = z.infer<typeof updateWorkoutTemplateSchema>;
export type MoveWorkoutTemplateDto = z.infer<typeof moveWorkoutTemplateSchema>;
export type CloneWorkoutTemplateDto = z.infer<typeof cloneWorkoutTemplateSchema>;
export type ArchiveWorkoutTemplateDto = z.infer<typeof archiveWorkoutTemplateSchema>;
export type WorkoutTemplateListDto = z.infer<typeof workoutTemplateListSchema>;
export type ReorderWorkoutTemplatesDto = z.infer<typeof reorderWorkoutTemplatesSchema>;
