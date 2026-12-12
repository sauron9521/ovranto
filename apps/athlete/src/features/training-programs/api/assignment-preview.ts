import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { webApi } from '@shared/api/client';
import { AssignmentAccessError, daySchema } from './assigned-workout';
import { trainingProgramQueryKeys } from '../lib/training-program-query-keys';

const uuid = z.string().uuid();
const decimal = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .nullable();
const count = z.number().int().nonnegative().nullable();
const notes = z.string().nullable();
const setSchema = z.object({
  id: uuid,
  programExerciseId: uuid,
  setNumber: z.number().int().positive(),
  setType: z.enum(['WORKING', 'WARMUP', 'DROP_SET', 'AMRAP']),
  plannedReps: count,
  plannedWeightKg: decimal,
  plannedDurationSeconds: count,
  plannedDistanceMeters: decimal,
  restSeconds: count,
  targetRpe: decimal,
  targetRir: count,
  notes,
});
const exerciseSchema = z.object({
  id: uuid,
  workoutId: uuid,
  exerciseNameSnapshot: z.string().min(1),
  notes,
  sets: z.array(setSchema),
});
const scheduleDay = daySchema.extend({ notes, exercises: z.array(exerciseSchema) });
const timestamp = z.string().datetime({ offset: true }).nullable();
const workout = z.object({
  id: uuid,
  title: z.string(),
  status: z.enum(['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
  scheduledAt: timestamp,
  startedAt: timestamp,
  completedAt: timestamp,
});
const schema = z.object({
  id: uuid,
  athleteId: uuid,
  versionId: uuid,
  status: z.enum(['ACTIVE', 'COMPLETED', 'CANCELLED', 'TERMINATED']),
  trainerAthlete: z.object({
    athleteId: uuid,
    status: z.enum(['ACTIVE', 'TERMINATED', 'PENDING', 'DECLINED', 'CANCELLED']),
  }),
  version: z.object({
    id: uuid,
    status: z.literal('PUBLISHED'),
    title: z.string(),
    description: notes,
    version: z.number().int().positive(),
    workouts: z.array(scheduleDay),
  }),
  workouts: z.array(workout),
});

export type PreviewDay = z.infer<typeof scheduleDay>;
export type PreviewSet = z.infer<typeof setSchema>;
export type AssignmentPreview = ReturnType<typeof parseAssignmentPreview>;

export function parseAssignmentPreview(athleteId: string, assignmentId: string, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AssignmentAccessError(404);
  const row = parsed.data;
  // Dual-capability accounts can also receive a trainer-side response.
  if (
    row.id !== assignmentId ||
    row.athleteId !== athleteId ||
    row.trainerAthlete.athleteId !== athleteId ||
    row.versionId !== row.version.id ||
    row.version.workouts.some(
      (day) =>
        day.versionId !== row.versionId ||
        day.exercises.some(
          (ex) => ex.workoutId !== day.id || ex.sets.some((set) => set.programExerciseId !== ex.id),
        ),
    )
  )
    throw new AssignmentAccessError(404);
  const days = row.version.workouts.sort(
    (a, b) => a.weekNumber - b.weekNumber || a.dayNumber - b.dayNumber,
  );
  return {
    ...row,
    canPlan: row.status === 'ACTIVE' && row.trainerAthlete.status === 'ACTIVE',
    weeks: Array.from(new Set(days.map((day) => day.weekNumber))),
  };
}

export function assignmentPreviewQuery(athleteId: string, assignmentId: string) {
  return queryOptions({
    queryKey: trainingProgramQueryKeys.assignmentPreview(athleteId, assignmentId),
    queryFn: async ({ signal }) => {
      const { response, data } = await webApi.GET(
        '/v1/training-programs/assignments/{assignmentId}',
        { params: { path: { assignmentId } }, signal, cache: 'no-store' },
      );
      if (response.status !== 200) throw new AssignmentAccessError(response.status);
      return parseAssignmentPreview(athleteId, assignmentId, data);
    },
    retry: false,
    gcTime: 0,
  });
}
