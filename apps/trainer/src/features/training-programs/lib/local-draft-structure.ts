import type { DraftSchedule, DraftDay, DraftExercise } from '@/shared/lib/program-draft-schedule';
import type { DraftExerciseWrite } from './write-trainer-draft-exercise';
import type { DraftSetWrite } from './write-trainer-draft-set';
import { isChangedPermutation, moveToIndex } from './draft-order';

export function replaceLocalDay(schedule: DraftSchedule, day: DraftDay): DraftSchedule {
  return {
    ...schedule,
    days: [...schedule.days.filter((row) => row.id !== day.id), day].sort(
      (a, b) => a.weekNumber - b.weekNumber || a.dayNumber - b.dayNumber,
    ),
  };
}
function reorder<T extends { id: string }>(
  rows: T[],
  ids: string[] | null | undefined,
): T[] | null {
  if (
    !ids ||
    !isChangedPermutation(
      rows.map((row) => row.id),
      ids,
    )
  )
    return null;
  return ids.map((id) => rows.find((row) => row.id === id)!);
}
export function applyLocalExercise(day: DraftDay, write: DraftExerciseWrite): DraftDay | null {
  const rows = day.exercises;
  let exercises: DraftExercise[];
  if (write.kind === 'add') {
    if (
      !write.exerciseName?.trim() ||
      rows.some((row) => row.exerciseId.toLowerCase() === write.exerciseId.toLowerCase())
    )
      return null;
    exercises = [
      ...rows,
      {
        id: crypto.randomUUID(),
        exerciseId: write.exerciseId,
        exerciseNameSnapshot: write.exerciseName,
        notes: null,
        sets: [],
      },
    ];
  } else if (write.kind === 'move' || write.kind === 'reorder') {
    const ids = rows.map((row) => row.id);
    const ordered = reorder(
      rows,
      write.kind === 'reorder'
        ? write.exerciseIds
        : moveToIndex(ids, write.rowId, ids.indexOf(write.rowId) + write.direction),
    );
    if (!ordered) return null;
    exercises = ordered;
  } else {
    if (!rows.some((row) => row.id === write.rowId)) return null;
    exercises =
      write.kind === 'remove'
        ? rows.filter((row) => row.id !== write.rowId)
        : rows.map((row) => (row.id === write.rowId ? { ...row, notes: write.notes } : row));
  }
  return { ...day, exercises };
}
export function applyLocalSet(day: DraftDay, write: DraftSetWrite): DraftDay | null {
  const exercise = day.exercises.find((row) => row.id === write.exerciseId);
  if (!exercise) return null;
  const rows = exercise.sets;
  let sets = rows;
  if (write.kind === 'add') {
    sets = [
      ...rows,
      {
        id: crypto.randomUUID(),
        setNumber: Math.max(0, ...rows.map((row) => row.setNumber)) + 1,
        ...write.values,
      },
    ];
  } else if (write.kind === 'move' || write.kind === 'reorder') {
    const ids = rows.map((row) => row.id);
    const ordered = reorder(
      rows,
      write.kind === 'reorder'
        ? write.setIds
        : moveToIndex(ids, write.setId, ids.indexOf(write.setId) + write.direction),
    );
    if (!ordered) return null;
    sets = ordered.map((row, i) => ({ ...row, setNumber: i + 1 }));
  } else {
    if (!rows.some((row) => row.id === write.setId)) return null;
    sets =
      write.kind === 'remove'
        ? rows.filter((row) => row.id !== write.setId)
        : rows.map((row) => (row.id === write.setId ? { ...row, ...write.values } : row));
  }
  // Keep the local tree representable after a remove/add sequence even if the
  // baseline contains gaps. Reordering is emitted only when numbers differ.
  if (write.kind === 'add' || write.kind === 'remove')
    sets = sets.map((row, i) => ({ ...row, setNumber: i + 1 }));
  return {
    ...day,
    exercises: day.exercises.map((row) => (row.id === exercise.id ? { ...row, sets } : row)),
  };
}
