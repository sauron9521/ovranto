import type { operations } from '@ovranto/api-client';

import { isProgramUuid, type DraftDay } from '@/shared/lib/program-draft-schedule';

import {
  draftWorkoutsPath,
  requestDraftSchedule,
  type DraftScheduleWriteResult,
  type DraftWriteScope,
} from './request-draft-schedule';

type AddBody =
  operations['TrainingProgramExercisesController_addExercise_v1']['requestBody']['content']['application/json'];
type NotesBody =
  operations['TrainingProgramExercisesController_updateExercise_v1']['requestBody']['content']['application/json'];
type ReorderBody =
  operations['TrainingProgramExercisesController_reorderExercises_v1']['requestBody']['content']['application/json'];

export type DraftExerciseWrite =
  | { kind: 'add'; exerciseId: string }
  | { kind: 'notes'; rowId: string; notes: string | null }
  | { kind: 'move'; rowId: string; direction: -1 | 1 }
  | { kind: 'remove'; rowId: string };

export async function writeTrainerDraftExercise(
  scope: DraftWriteScope,
  day: DraftDay,
  write: DraftExerciseWrite,
  send: typeof fetch = fetch,
): Promise<DraftScheduleWriteResult> {
  if (!isProgramUuid(scope.programId) || !isProgramUuid(scope.id) || !isProgramUuid(day.id)) {
    return { kind: 'invalid' };
  }

  const rows = day.exercises;
  const exercises = draftWorkoutsPath(scope) + '/' + day.id + '/exercises';
  if (write.kind === 'add') {
    if (
      !isProgramUuid(write.exerciseId) ||
      rows.some((row) => row.exerciseId === write.exerciseId)
    ) {
      return { kind: 'invalid' };
    }
    const body: AddBody = { exerciseId: write.exerciseId };
    const result = await requestDraftSchedule(scope, exercises, 'POST', body, send);
    if (result.kind !== 'ready') return result;
    const updated = result.schedule.days.find((row) => row.id === day.id);
    const before = new Set(rows.map((row) => row.id));
    return updated?.exercises.some(
      (row) => row.exerciseId === write.exerciseId && !before.has(row.id),
    )
      ? { kind: 'saved', schedule: result.schedule, workoutId: day.id }
      : { kind: 'uncertain' };
  }

  const index = rows.findIndex((row) => row.id === write.rowId);
  if (!isProgramUuid(write.rowId) || index < 0) return { kind: 'invalid' };
  if (write.kind === 'move') {
    const target = index + write.direction;
    if (target < 0 || target >= rows.length || rows.length > 100) return { kind: 'invalid' };
    const exerciseIds = rows.map((row) => row.id);
    [exerciseIds[index], exerciseIds[target]] = [exerciseIds[target]!, exerciseIds[index]!];
    const body: ReorderBody = { exerciseIds };
    const result = await requestDraftSchedule(scope, exercises + '/reorder', 'PATCH', body, send);
    if (result.kind === 'invalid') return { kind: 'conflict' };
    if (result.kind !== 'ready') return result;
    const updated = result.schedule.days.find((row) => row.id === day.id);
    return updated?.exercises.length === exerciseIds.length &&
      exerciseIds.every((id, position) => updated.exercises[position]?.id === id)
      ? { kind: 'saved', schedule: result.schedule, workoutId: day.id }
      : { kind: 'uncertain' };
  }

  if (write.kind === 'notes' && write.notes !== null && write.notes.length > 5000) {
    return { kind: 'invalid' };
  }
  const body: NotesBody | undefined = write.kind === 'notes' ? { notes: write.notes } : undefined;
  const result = await requestDraftSchedule(
    scope,
    exercises + '/' + write.rowId,
    write.kind === 'remove' ? 'DELETE' : 'PATCH',
    body,
    send,
  );
  if (result.kind !== 'ready') return result;
  const updated = result.schedule.days.find((row) => row.id === day.id);
  const exercise = updated?.exercises.find((row) => row.id === write.rowId);
  return updated && (write.kind === 'remove' ? !exercise : exercise?.notes === write.notes)
    ? { kind: 'saved', schedule: result.schedule, workoutId: day.id }
    : { kind: 'uncertain' };
}
