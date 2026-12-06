import type { operations } from '@ovranto/api-client';

type FindVersion = operations['TrainingProgramVersionsController_findVersion_v1'];
type ApiVersion = FindVersion['responses'][200]['content']['application/json'];

export type DraftDay = Pick<
  ApiVersion['workouts'][number],
  'id' | 'weekNumber' | 'dayNumber' | 'title' | 'notes'
> & { exerciseCount: number };

export type DraftSchedule = Pick<ApiVersion, 'id' | 'programId' | 'durationWeeks'> & {
  days: DraftDay[];
};

export function isProgramUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isIntegerInRange(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
}

/** Project the version response onto the fields required by the schedule editor. */
export function parseDraftSchedule(
  value: unknown,
  programId: string,
  versionId: string,
): DraftSchedule | null {
  if (!value || typeof value !== 'object') return null;
  const version = value as Partial<ApiVersion>;
  if (
    !isProgramUuid(version.id) ||
    version.id.toLowerCase() !== versionId.toLowerCase() ||
    !isProgramUuid(version.programId) ||
    version.programId.toLowerCase() !== programId.toLowerCase() ||
    version.status !== 'DRAFT' ||
    (version.durationWeeks !== null && !isIntegerInRange(version.durationWeeks, 52)) ||
    !Array.isArray(version.workouts) ||
    version.workouts.length > (version.durationWeeks ?? 52) * 7
  ) {
    return null;
  }

  const ids = new Set<string>();
  const slots = new Set<number>();
  const days: DraftDay[] = [];
  for (const row of version.workouts) {
    if (
      !row ||
      !isProgramUuid(row.id) ||
      row.versionId !== version.id ||
      !isIntegerInRange(row.weekNumber, version.durationWeeks ?? 52) ||
      !isIntegerInRange(row.dayNumber, 7) ||
      typeof row.title !== 'string' ||
      !row.title.trim() ||
      (row.notes !== null && typeof row.notes !== 'string') ||
      !Array.isArray(row.exercises)
    )
      return null;

    const slot = (row.weekNumber - 1) * 7 + row.dayNumber;
    if (ids.has(row.id.toLowerCase()) || slots.has(slot)) return null;
    ids.add(row.id.toLowerCase());
    slots.add(slot);
    const { id, weekNumber, dayNumber, title, notes } = row;
    days.push({ id, weekNumber, dayNumber, title, notes, exerciseCount: row.exercises.length });
  }

  return {
    id: version.id,
    programId: version.programId,
    durationWeeks: version.durationWeeks,
    days: days.sort((a, b) => a.weekNumber - b.weekNumber || a.dayNumber - b.dayNumber),
  };
}
