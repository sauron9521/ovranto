import type { operations } from '@ovranto/api-client';

import { isProgramUuid } from '@/shared/lib/program-draft-schedule';

import {
  draftWorkoutsPath,
  requestDraftSchedule,
  type DraftScheduleWriteResult,
  type DraftWriteScope,
} from './request-draft-schedule';

type CreateBody =
  operations['TrainingProgramWorkoutsController_createWorkout_v1']['requestBody']['content']['application/json'];
type UpdateBody =
  operations['TrainingProgramWorkoutsController_updateWorkout_v1']['requestBody']['content']['application/json'];

export type DayFields = Record<'title' | 'weekNumber' | 'dayNumber' | 'notes', string>;
export type DayFieldErrors = Partial<Record<keyof DayFields, true>>;
export type DraftDayWrite =
  | { kind: 'create'; body: CreateBody }
  | { kind: 'edit'; workoutId: string; body: UpdateBody }
  | { kind: 'delete'; workoutId: string };

export function validateDraftDay(fields: DayFields, maxWeek: number) {
  const title = fields.title.trim();
  const notes = fields.notes.trim();
  const week = fields.weekNumber.trim();
  const day = fields.dayNumber.trim();
  const weekNumber = Number(week);
  const dayNumber = Number(day);
  const errors: DayFieldErrors = {};
  if (title.length < 2 || title.length > 120) errors.title = true;
  if (!/^\d+$/.test(week) || weekNumber < 1 || weekNumber > maxWeek) errors.weekNumber = true;
  if (!/^\d+$/.test(day) || dayNumber < 1 || dayNumber > 7) errors.dayNumber = true;
  if (notes.length > 5000) errors.notes = true;

  return { errors, body: { title, weekNumber, dayNumber, notes: notes || null } };
}

export async function writeTrainerDraftDay(
  scope: DraftWriteScope,
  write: DraftDayWrite,
  send: typeof fetch = fetch,
): Promise<DraftScheduleWriteResult> {
  if (
    !isProgramUuid(scope.programId) ||
    !isProgramUuid(scope.id) ||
    (write.kind !== 'create' && !isProgramUuid(write.workoutId))
  )
    return { kind: 'invalid' };

  const workouts = draftWorkoutsPath(scope);
  const url = write.kind === 'create' ? workouts : workouts + '/' + write.workoutId;
  const method = write.kind === 'create' ? 'POST' : write.kind === 'edit' ? 'PATCH' : 'DELETE';
  const result = await requestDraftSchedule(
    scope,
    url,
    method,
    write.kind === 'delete' ? undefined : write.body,
    send,
  );
  if (result.kind !== 'ready') return result;
  const { schedule } = result;

  if (write.kind === 'delete') {
    return schedule.days.some((day) => day.id === write.workoutId)
      ? { kind: 'uncertain' }
      : { kind: 'saved', schedule, workoutId: null };
  }
  const { title, weekNumber, dayNumber, notes } = write.body;
  const saved = schedule.days.find(
    (day) =>
      day.weekNumber === weekNumber &&
      day.dayNumber === dayNumber &&
      day.title === title &&
      day.notes === (notes ?? null) &&
      (write.kind === 'create' || day.id === write.workoutId),
  );
  return saved ? { kind: 'saved', schedule, workoutId: saved.id } : { kind: 'uncertain' };
}
