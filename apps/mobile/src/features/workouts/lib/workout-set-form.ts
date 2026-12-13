import { z } from 'zod';
import type { WorkoutDetails } from '../model/workout-details-query';

type WorkoutSet = WorkoutDetails['exercises'][number]['sets'][number];

function numericText(min: number, max: number, precision: 0 | 1 | 2, message: string) {
  const pattern =
    precision === 0 ? /^\d+$/ : precision === 1 ? /^\d+(?:[.,]\d)?$/ : /^\d+(?:[.,]\d{1,2})?$/;
  return z
    .string()
    .trim()
    .refine((text) => {
      if (text === '') return true;
      const value = Number(text.replace(',', '.'));
      return pattern.test(text) && value >= min && value <= max;
    }, message);
}

export const workoutSetFormSchema = z.object({
  actualReps: numericText(1, 1000, 0, 'invalidReps'),
  actualWeightKg: numericText(0, 999999.99, 2, 'invalidWeight'),
  actualDurationSeconds: numericText(1, 604800, 0, 'invalidDuration'),
  actualDistanceMeters: numericText(0, 99999999.99, 2, 'invalidDistance'),
  restSeconds: numericText(0, 86400, 0, 'invalidRest'),
  rpe: numericText(1, 10, 1, 'invalidRpe'),
  rir: numericText(0, 10, 0, 'invalidRir'),
  notes: z.string().trim().max(5000, 'invalidNotes'),
});

export type WorkoutSetFormValues = z.infer<typeof workoutSetFormSchema>;

export function workoutSetDefaults(set: WorkoutSet): WorkoutSetFormValues {
  // A saved null is deliberate. Targets are not measurements of perceived effort.
  const pending = set.status === 'PENDING';
  return {
    actualReps: String(set.actualReps ?? (pending ? set.plannedReps : null) ?? ''),
    actualWeightKg: String(set.actualWeightKg ?? (pending ? set.plannedWeightKg : null) ?? ''),
    actualDurationSeconds: String(
      set.actualDurationSeconds ?? (pending ? set.plannedDurationSeconds : null) ?? '',
    ),
    actualDistanceMeters: String(
      set.actualDistanceMeters ?? (pending ? set.plannedDistanceMeters : null) ?? '',
    ),
    restSeconds: String(set.restSeconds ?? ''),
    rpe: String(set.rpe ?? ''),
    rir: String(set.rir ?? ''),
    notes: set.notes ?? '',
  };
}

function numberOrNull(text: string) {
  return text === '' ? null : Number(text.replace(',', '.'));
}

export function workoutSetPayload(values: WorkoutSetFormValues, set: WorkoutSet) {
  // Omit unused optional metrics, but send explicit null when clearing a saved value.
  return {
    status: 'COMPLETED' as const,
    expectedRevision: set.revision,
    actualReps: numberOrNull(values.actualReps),
    actualWeightKg: numberOrNull(values.actualWeightKg),
    ...(values.actualDurationSeconds || set.actualDurationSeconds != null
      ? { actualDurationSeconds: numberOrNull(values.actualDurationSeconds) }
      : {}),
    ...(values.actualDistanceMeters || set.actualDistanceMeters != null
      ? { actualDistanceMeters: numberOrNull(values.actualDistanceMeters) }
      : {}),
    ...(values.restSeconds !== String(set.restSeconds ?? '')
      ? { restSeconds: numberOrNull(values.restSeconds) }
      : {}),
    ...(values.rpe || set.rpe != null ? { rpe: numberOrNull(values.rpe) } : {}),
    ...(values.rir || set.rir != null ? { rir: numberOrNull(values.rir) } : {}),
    ...(values.notes !== (set.notes ?? '') ? { notes: values.notes || null } : {}),
  };
}
