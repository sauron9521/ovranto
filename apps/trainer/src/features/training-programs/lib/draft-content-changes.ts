import type { operations } from '@ovranto/api-client';
import type { DraftSchedule } from '@/shared/lib/program-draft-schedule';
import { fieldsForSet, validateSet, type SetValues } from '@/shared/lib/program-draft-set';

export type DraftContentBody =
  operations['TrainingProgramVersionsController_saveDraftContent_v1']['requestBody']['content']['application/json'];
export type ContentChange = Extract<
  DraftContentBody['changes'][number],
  { kind: 'workout' | 'exercise' | 'set' }
>;
export const maxContentChanges = 50;

// Compare the complete editable projection, preserving ordered arrays but not
// incidental object property insertion order (local versus API-created rows).
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : entry,
  );
}
export function sameSchedule(a: DraftSchedule, b: DraftSchedule): boolean {
  return canonical(a) === canonical(b);
}

export function applyContentChange(schedule: DraftSchedule, change: ContentChange): DraftSchedule {
  return {
    ...schedule,
    days: schedule.days.map((day) => {
      if (day.id !== change.workoutId) return day;
      if (change.kind === 'workout') return { ...day, ...change.values };
      return {
        ...day,
        exercises: day.exercises.map((exercise) => {
          if (exercise.id !== change.exerciseId) return exercise;
          if (change.kind === 'exercise') return { ...exercise, ...change.values };
          return {
            ...exercise,
            sets: exercise.sets.map((set) =>
              set.id === change.setId ? { ...set, ...change.values } : set,
            ),
          };
        }),
      };
    }),
  };
}

export function collectContentChanges(
  base: DraftSchedule,
  working: DraftSchedule,
): ContentChange[] {
  const changes: ContentChange[] = [];
  for (const day of working.days) {
    const original = base.days.find((row) => row.id === day.id);
    if (!original) continue;
    if (day.title !== original.title || day.notes !== original.notes) {
      changes.push({
        kind: 'workout',
        workoutId: day.id,
        values: {
          ...(day.title !== original.title ? { title: day.title } : {}),
          ...(day.notes !== original.notes ? { notes: day.notes } : {}),
        },
      });
    }
    for (const exercise of day.exercises) {
      const oldExercise = original.exercises.find((row) => row.id === exercise.id);
      if (!oldExercise) continue;
      if (exercise.notes !== oldExercise.notes)
        changes.push({
          kind: 'exercise',
          workoutId: day.id,
          exerciseId: exercise.id,
          values: { notes: exercise.notes },
        });
      for (const set of exercise.sets) {
        const oldSet = oldExercise.sets.find((row) => row.id === set.id);
        if (!oldSet) continue;
        const values = validateSet(fieldsForSet(set));
        if (!values) continue;
        const keys = Object.keys(values) as (keyof SetValues)[];
        const changed = Object.fromEntries(
          keys.filter((key) => values[key] !== oldSet[key]).map((key) => [key, values[key]]),
        ) as Partial<SetValues>;
        if (Object.keys(changed).length)
          changes.push({
            kind: 'set',
            workoutId: day.id,
            exerciseId: exercise.id,
            setId: set.id,
            values: changed,
          });
      }
    }
  }
  return changes;
}
