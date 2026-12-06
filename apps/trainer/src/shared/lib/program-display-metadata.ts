import type { Locale } from '@ovranto/i18n';
import type { operations } from '@ovranto/api-client';

type Version =
  operations['TrainingProgramVersionsController_findVersion_v1']['responses'][200]['content']['application/json'];
export type ExerciseType = Version['workouts'][number]['exercises'][number]['exerciseTypeSnapshot'];

export function readProgramTimestamp(value: unknown): string | null {
  // Dates are presentation-only; an absent or invalid timestamp must not
  // make an otherwise usable program inaccessible or imply a fabricated date.
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  )
    return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const normalized = date.toISOString();
  return normalized.slice(0, 19) === value.slice(0, 19) ? normalized : null;
}

export function formatProgramTimestamp(value: string, locale: Locale): string {
  return (
    new Intl.DateTimeFormat(locale === 'uk' ? 'uk-UA' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(value)) + ' UTC'
  );
}

export function readExerciseType(value: unknown): ExerciseType | null {
  switch (value) {
    case 'STRENGTH':
    case 'CARDIO':
    case 'MOBILITY':
    case 'PLYOMETRIC':
    case 'OTHER':
      return value;
    default:
      return null;
  }
}
