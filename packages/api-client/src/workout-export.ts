import type { operations } from './generated/schema.js';
import { z } from 'zod';
import { csvCell } from './export-file';

type Workout =
  operations['WorkoutsController_exportCompleted_v1']['responses'][200]['content']['application/json']['workout'];
export const pageSize = 20;
const decimal = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .nullable();
const count = z.int().nonnegative();

// Match the single-workout result contract. Never spread raw list rows into a file.
const setSchema = z.object({
  setNumber: z.int().positive(),
  status: z.enum(['COMPLETED', 'PENDING', 'SKIPPED']),
  actualReps: count.nullable(),
  actualWeightKg: decimal,
  actualDurationSeconds: count.nullable(),
  actualDistanceMeters: decimal,
  rpe: decimal,
  rir: count.nullable(),
});
export const singleWorkoutSchema = z.object({
  schemaVersion: z.literal(1),
  text: z.string().min(1),
  workout: z.object({
    title: z.string(),
    completedAt: z.iso.datetime({ offset: true }).nullable(),
    exercises: z.array(
      z.object({
        name: z.string(),
        sets: setSchema
          .omit({ status: true })
          .array()
          .min(1)
          .refine((sets) => sets.every((set, i) => !i || set.setNumber > sets[i - 1]!.setNumber)),
      }),
    ),
  }),
});

const exerciseSchema = z.object({
  exerciseNameSnapshot: z.string(),
  sets: setSchema
    .array()
    .refine((sets) => sets.every((set, i) => !i || set.setNumber > sets[i - 1]!.setNumber)),
});
const workoutSchema = z.object({
  id: z.uuid(),
  athleteId: z.uuid(),
  status: z.literal('COMPLETED'),
  title: z.string(),
  completedAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value).toISOString())
    .nullable(),
  exercises: exerciseSchema.array(),
});

export const pageSchema = z.object({
  data: workoutSchema.array().max(pageSize),
  meta: z.object({ total: count, take: z.literal(pageSize), skip: count, totalPages: count }),
});

export function recordedResults(row: z.infer<typeof workoutSchema>): Workout {
  const exercises = row.exercises.flatMap(({ exerciseNameSnapshot, sets }) => {
    const completed = sets.flatMap(({ status, ...result }) =>
      status === 'COMPLETED' ? [result] : [],
    );
    return completed.length ? [{ name: exerciseNameSnapshot, sets: completed }] : [];
  });
  return { title: row.title, completedAt: row.completedAt, exercises };
}

const setColumns = [
  'setNumber',
  'actualReps',
  'actualWeightKg',
  'actualDurationSeconds',
  'actualDistanceMeters',
  'rpe',
  'rir',
] as const;
export const csvHeader = [
  'schemaVersion',
  'exportedAtUtc',
  'workoutNumber',
  'title',
  'completedAtUtc',
  'exerciseNumber',
  'exerciseName',
  ...setColumns,
].join(',');

export function workoutCsv(workout: Workout, ordinal: number, exportedAt: string) {
  const prefix = [1, exportedAt, ordinal, workout.title, workout.completedAt]
    .map(csvCell)
    .join(',');
  // Keep a row even for a legacy workout without recorded sets.
  if (!workout.exercises.length) return prefix + ','.repeat(setColumns.length + 2);
  return workout.exercises
    .flatMap(({ name, sets }, i) =>
      sets.map((set) =>
        [prefix, i + 1, csvCell(name), ...setColumns.map((key) => csvCell(set[key]))].join(','),
      ),
    )
    .join('\r\n');
}
