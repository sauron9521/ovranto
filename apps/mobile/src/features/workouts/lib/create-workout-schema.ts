import { z } from 'zod';
import { metricInputs } from './set-metric-inputs';
import type { operations } from '@ovranto/api-client';

export const mobileWorkoutFormSchema = z.object({
  title: z.string().trim().min(2, 'Назва повинна містити щонайменше 2 символи.').max(120),
  exerciseId: z.uuid('Оберіть вправу.'),
  reps: z
    .string()
    .regex(/^\d+$/, 'Введіть ціле число повторень.')
    .refine(
      (value) => Number(value) >= 1 && Number(value) <= 1000,
      'Кількість повторень має бути від 1 до 1000.',
    ),
});

export type CreateWorkoutBody =
  operations['WorkoutsController_create']['requestBody']['content']['application/json'];

export type CreateOneWorkout = {
  title: string;
  exerciseId: string;
  plannedReps: number;
};

export function buildMobileWorkoutBody(input: CreateOneWorkout): CreateWorkoutBody {
  return {
    title: input.title.trim(),
    exercises: [
      {
        exerciseId: input.exerciseId,
        sets: [{ setType: 'WORKING', plannedReps: input.plannedReps }],
      },
    ],
  };
}

/** Reuse the same key when retrying an uncertain POST response with identical input. */
export type WorkoutCreationAttempt = { fingerprint: string; key: string };

export function resolveWorkoutCreationAttempt(
  input: CreateOneWorkout,
  previous: WorkoutCreationAttempt | null,
  createKey: () => string,
): WorkoutCreationAttempt {
  const fingerprint = JSON.stringify(buildMobileWorkoutBody(input));
  if (previous?.fingerprint === fingerprint) return previous;
  return { fingerprint, key: createKey() };
}

// Legacy weight inputs also accepted fractional values without a leading zero.
const plannedWeightSchema = z
  .string()
  .trim()
  .refine(
    (text) => /^[.,]\d{1,2}$/.test(text) || metricInputs.weightKg.safeParse(text).success,
    'invalidWeight',
  );

const plannedSetSchema = z
  .object({
    setType: z.enum(['WARMUP', 'DROP_SET', 'AMRAP']).optional(),
    reps: metricInputs.reps,
    weightKg: plannedWeightSchema,
    durationSeconds: metricInputs.durationSeconds.optional(),
    distanceMeters: metricInputs.distanceMeters.optional(),
    restSeconds: metricInputs.restSeconds.optional(),
    targetRpe: metricInputs.rpe.optional(),
    targetRir: metricInputs.rir.optional(),
  })
  .refine((set) => Boolean(set.reps || set.durationSeconds || set.distanceMeters), {
    path: ['reps'],
    message: 'missingPlan',
  });

export const maxPlannedSets = 100;

const multiExerciseSchema = z.object({
  exerciseId: z.uuid('Оберіть вправу.'),
  sets: z.array(plannedSetSchema).min(1).max(maxPlannedSets),
});

export const mobileMultiWorkoutFormSchema = z.object({
  title: z.string().trim().min(2, 'Назва повинна містити щонайменше 2 символи.').max(120),
  exercises: z.array(multiExerciseSchema).min(1).max(50),
});

export type MobileMultiWorkoutForm = z.infer<typeof mobileMultiWorkoutFormSchema>;

function decimal(text: string) {
  return Number(text.replace(',', '.'));
}

export function buildMobileMultiWorkoutBody(form: MobileMultiWorkoutForm): CreateWorkoutBody {
  return {
    title: form.title.trim(),
    exercises: form.exercises.map((exercise) => ({
      exerciseId: exercise.exerciseId,
      sets: exercise.sets.map((set) => ({
        setType: set.setType ?? ('WORKING' as const),
        // Preserve key order and omit blank fields for frozen draft request bodies.
        ...(set.reps && { plannedReps: Number(set.reps) }),
        ...(set.weightKg && { plannedWeightKg: decimal(set.weightKg) }),
        ...(set.durationSeconds && { plannedDurationSeconds: Number(set.durationSeconds) }),
        ...(set.distanceMeters && { plannedDistanceMeters: decimal(set.distanceMeters) }),
        ...(set.restSeconds && { restSeconds: Number(set.restSeconds) }),
        ...(set.targetRpe && { targetRpe: decimal(set.targetRpe) }),
        ...(set.targetRir && { targetRir: Number(set.targetRir) }),
      })),
    })),
  };
}

/** Reuse the same idempotency key for the same canonical payload after ambiguous failures. */
export function resolveMultiWorkoutCreationAttempt(
  form: MobileMultiWorkoutForm,
  previous: WorkoutCreationAttempt | null,
  createKey: () => string,
): WorkoutCreationAttempt {
  const fingerprint = JSON.stringify(buildMobileMultiWorkoutBody(form));
  if (previous?.fingerprint === fingerprint) return previous;
  return { fingerprint, key: createKey() };
}
