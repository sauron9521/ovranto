import {
  readExerciseType,
  type ExerciseType,
  readProgramTimestamp,
} from './program-display-metadata';
import { programStructureIssues } from '@ovranto/domain';
import { parseVersionSchedule, type DraftSchedule } from './program-draft-schedule';
import type { DraftSettings } from './program-draft-settings';

export type DraftPreview = DraftSchedule &
  Pick<DraftSettings, 'title' | 'description'> & {
    version: number;
    createdAt: string | null;
    updatedAt: string | null;
    exerciseTypes: Record<string, ExerciseType>;
  };

export function parseDraftPreview(
  value: unknown,
  programId: string,
  versionId: string,
): DraftPreview | null {
  return parseVersionPreview(value, programId, versionId, 'DRAFT');
}

export function parseVersionPreview(
  value: unknown,
  programId: string,
  versionId: string,
  status: 'DRAFT' | 'PUBLISHED',
): DraftPreview | null {
  const schedule = parseVersionSchedule(value, programId, versionId, status);
  if (!schedule || !value || typeof value !== 'object') return null;
  const { title, description, version } = value as Partial<DraftPreview>;
  if (
    typeof title !== 'string' ||
    title.trim().length < 2 ||
    title.length > 120 ||
    (description !== null && (typeof description !== 'string' || description.length > 5000)) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    return null;
  // Keep display-only metadata separate from the editable projection used
  // by revision comparisons and local recovery.
  const wire = value as {
    createdAt?: unknown;
    updatedAt?: unknown;
    workouts: { exercises: { id: string; exerciseTypeSnapshot?: unknown }[] }[];
  };
  const exerciseTypes: Record<string, ExerciseType> = {};
  for (const day of wire.workouts)
    for (const exercise of day.exercises) {
      const type = readExerciseType(exercise.exerciseTypeSnapshot);
      if (type) exerciseTypes[exercise.id] = type;
    }
  return {
    ...schedule,
    title,
    description,
    version,
    createdAt: readProgramTimestamp(wire.createdAt),
    updatedAt: readProgramTimestamp(wire.updatedAt),
    exerciseTypes,
  };
}

export function summarizeDraftPreview(preview: DraftPreview) {
  const weeks = new Map<number, DraftSchedule['days']>();
  let exercises = 0;
  let sets = 0;
  for (const day of preview.days) {
    const group = weeks.get(day.weekNumber) ?? [];
    group.push(day);
    weeks.set(day.weekNumber, group);
    exercises += day.exercises.length;
    for (const exercise of day.exercises) sets += exercise.sets.length;
  }
  return {
    weeks: [...weeks].map(([number, days]) => ({ number, days })),
    counts: { weeks: weeks.size, days: preview.days.length, exercises, sets },
    issues: programStructureIssues({
      durationWeeks: preview.durationWeeks,
      workouts: preview.days,
    }),
  };
}
