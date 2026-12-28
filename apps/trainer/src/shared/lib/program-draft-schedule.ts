import type { operations } from '@ovranto/api-client';

import { parseDraftSet, type DraftSet } from './program-draft-set';

type FindVersion = operations['TrainingProgramVersionsController_findVersion_v1'];
type ApiVersion = FindVersion['responses'][200]['content']['application/json'];
type ApiWorkout = ApiVersion['workouts'][number];

export type DraftExercise = Pick<
  ApiWorkout['exercises'][number],
  'id' | 'exerciseId' | 'exerciseNameSnapshot' | 'notes'
> & { sets: DraftSet[] };

export type DraftDay = Pick<ApiWorkout, 'id' | 'weekNumber' | 'dayNumber' | 'title' | 'notes'> & {
  exercises: DraftExercise[];
};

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
  return parseVersionSchedule(value, programId, versionId, 'DRAFT');
}

export function parseVersionSchedule(
  value: unknown,
  programId: string,
  versionId: string,
  status: 'DRAFT' | 'PUBLISHED',
): DraftSchedule | null {
  if (!value || typeof value !== 'object') return null;
  const version = value as Partial<ApiVersion>;
  if (
    !isProgramUuid(version.id) ||
    version.id.toLowerCase() !== versionId.toLowerCase() ||
    !isProgramUuid(version.programId) ||
    version.programId.toLowerCase() !== programId.toLowerCase() ||
    version.status !== status ||
    (version.durationWeeks !== null && !isIntegerInRange(version.durationWeeks, 52)) ||
    !Array.isArray(version.workouts) ||
    version.workouts.length > (version.durationWeeks ?? 52) * 7
  ) {
    return null;
  }

  // The editor addresses persisted rows globally; catalog exercise IDs may repeat.
  const ids = new Set([version.id.toLowerCase(), version.programId.toLowerCase()]);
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
    const exercises: DraftExercise[] = [];
    let previousOrder = -1;
    for (const exercise of row.exercises as ApiWorkout['exercises']) {
      if (
        !exercise ||
        !isProgramUuid(exercise.id) ||
        ids.has(exercise.id.toLowerCase()) ||
        exercise.workoutId !== id ||
        !isProgramUuid(exercise.exerciseId) ||
        typeof exercise.exerciseNameSnapshot !== 'string' ||
        !exercise.exerciseNameSnapshot.trim() ||
        (exercise.notes !== null && typeof exercise.notes !== 'string') ||
        !Number.isSafeInteger(exercise.sortOrder) ||
        exercise.sortOrder <= previousOrder ||
        !Array.isArray(exercise.sets)
      )
        return null;
      ids.add(exercise.id.toLowerCase());
      previousOrder = exercise.sortOrder;
      const {
        id: exerciseRowId,
        exerciseId,
        exerciseNameSnapshot,
        notes: exerciseNotes,
      } = exercise;
      const sets: DraftSet[] = [];
      let previousSetNumber = 0;
      for (const raw of exercise.sets) {
        const set = parseDraftSet(raw, exerciseRowId);
        if (!set || ids.has(set.id.toLowerCase()) || set.setNumber <= previousSetNumber)
          return null;
        ids.add(set.id.toLowerCase());
        previousSetNumber = set.setNumber;
        sets.push(set);
      }
      exercises.push({
        id: exerciseRowId,
        exerciseId,
        exerciseNameSnapshot,
        notes: exerciseNotes,
        sets,
      });
    }
    days.push({ id, weekNumber, dayNumber, title, notes, exercises });
  }

  return {
    id: version.id,
    programId: version.programId,
    durationWeeks: version.durationWeeks,
    days: days.sort((a, b) => a.weekNumber - b.weekNumber || a.dayNumber - b.dayNumber),
  };
}
