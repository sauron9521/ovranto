import { programStructureIssues } from '@ovranto/domain';
import { parseDraftSchedule, type DraftSchedule } from './program-draft-schedule';
import type { DraftSettings } from './program-draft-settings';

export type DraftPreview = DraftSchedule &
  Pick<DraftSettings, 'title' | 'description'> & { version: number };

export function parseDraftPreview(
  value: unknown,
  programId: string,
  versionId: string,
): DraftPreview | null {
  const schedule = parseDraftSchedule(value, programId, versionId);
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
  return { ...schedule, title, description, version };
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
