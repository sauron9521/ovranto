import type { operations } from '@ovranto/api-client';

import {
  isProgramUuid,
  parseDraftSchedule,
  type DraftSchedule,
} from '@/shared/lib/program-draft-schedule';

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

export type DraftDayWriteResult =
  | { kind: 'saved'; schedule: DraftSchedule; workoutId: string | null }
  | {
      kind:
        'invalid' | 'conflict' | 'unavailable' | 'rate_limited' | 'unauthenticated' | 'uncertain';
    };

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
  { programId, id: versionId }: Pick<DraftSchedule, 'programId' | 'id'>,
  write: DraftDayWrite,
  send: typeof fetch = fetch,
): Promise<DraftDayWriteResult> {
  if (
    !isProgramUuid(programId) ||
    !isProgramUuid(versionId) ||
    (write.kind !== 'create' && !isProgramUuid(write.workoutId))
  )
    return { kind: 'invalid' };

  const workouts = `/backend/v1/training-programs/${programId}/versions/${versionId}/workouts`;
  const url = write.kind === 'create' ? workouts : workouts + '/' + write.workoutId;
  const method = write.kind === 'create' ? 'POST' : write.kind === 'edit' ? 'PATCH' : 'DELETE';

  try {
    const response = await send(url, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
      headers:
        write.kind === 'delete'
          ? { accept: 'application/json' }
          : { accept: 'application/json', 'content-type': 'application/json' },
      body: write.kind !== 'delete' ? JSON.stringify(write.body) : undefined,
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403 || response.status === 404) return { kind: 'unavailable' };
    if (response.status === 409) return { kind: 'conflict' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if (response.status === 400 || response.status === 422) return { kind: 'invalid' };
    if (response.status !== (write.kind === 'create' ? 201 : 200)) return { kind: 'uncertain' };
    const schedule = parseDraftSchedule(await response.json(), programId, versionId);
    if (!schedule) return { kind: 'uncertain' };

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
  } catch {
    // A transport or payload error can follow a committed write.
    return { kind: 'uncertain' };
  }
}
