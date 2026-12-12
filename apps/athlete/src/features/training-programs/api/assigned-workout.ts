import type { operations } from '@ovranto/api-client';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { webApi } from '@shared/api/client';
import type { TrainingAssignmentItem } from '../lib/training-programs-list';
import { trainingProgramQueryKeys } from '../lib/training-program-query-keys';

export type Source = Pick<TrainingAssignmentItem, 'id' | 'athleteId' | 'versionId'>;
type Body =
  operations['WorkoutsController_createFromProgram_v1']['requestBody']['content']['application/json'];
const uuid = z.string().uuid();
export const daySchema = z.object({
  id: uuid,
  versionId: uuid,
  weekNumber: z.number().int().positive(),
  dayNumber: z.number().int().min(1).max(7),
  title: z.string().min(1),
});
const detail = z.object({
  id: uuid,
  athleteId: uuid,
  versionId: uuid,
  status: z.literal('ACTIVE'),
  trainerAthlete: z.object({ status: z.literal('ACTIVE'), athleteId: uuid }),
  version: z.object({ id: uuid, status: z.literal('PUBLISHED'), workouts: z.array(daySchema) }),
});

export class AssignmentAccessError extends Error {
  constructor(readonly status: number) {
    super('Assignment unavailable');
  }
}

export function assignedDays(source: Source, value: unknown) {
  const parsed = detail.safeParse(value);
  if (!parsed.success) throw new AssignmentAccessError(404);
  const row = parsed.data;
  if (
    row.id !== source.id ||
    row.athleteId !== source.athleteId ||
    row.trainerAthlete.athleteId !== source.athleteId ||
    row.versionId !== source.versionId ||
    row.version.id !== source.versionId ||
    row.version.workouts.some((item) => item.versionId !== source.versionId)
  )
    throw new AssignmentAccessError(404);
  return row.version.workouts.sort(
    (a, b) => a.weekNumber - b.weekNumber || a.dayNumber - b.dayNumber,
  );
}

export function assignedDaysQuery(source: Source) {
  return queryOptions({
    queryKey: [
      ...trainingProgramQueryKeys.assignments(),
      'days',
      source.athleteId,
      source.id,
      source.versionId,
    ],
    queryFn: async ({ signal }) => {
      const { response, data } = await webApi.GET(
        '/v1/training-programs/assignments/{assignmentId}',
        { params: { path: { assignmentId: source.id } }, signal },
      );
      if (response.status !== 200) throw new AssignmentAccessError(response.status);
      return assignedDays(source, data);
    },
    retry: false,
    gcTime: 0,
  });
}

const created = z.object({
  id: uuid,
  athleteId: uuid,
  createdById: uuid,
  programAssignmentId: uuid,
  programWorkoutId: uuid,
});
export type PlanResult =
  | { kind: 'saved'; id: string }
  | { kind: 'expired' | 'unavailable' | 'uncertain' | 'storage' | 'limited' };

export async function planWorkout(
  source: Source,
  programWorkoutId: string,
  send: typeof fetch = fetch,
): Promise<PlanResult> {
  const body: Body = { assignmentId: source.id, programWorkoutId };
  const slot = ['ovranto:program-workout:v1', source.athleteId, source.id, programWorkoutId].join(
    ':',
  );
  let key: string;
  try {
    key = sessionStorage.getItem(slot) ?? crypto.randomUUID();
    if (!uuid.safeParse(key).success) return { kind: 'storage' };
    sessionStorage.setItem(slot, key);
  } catch {
    return { kind: 'storage' };
  }
  try {
    // Explicit retries use the same key after a lost response, even after reload.
    const response = await send('/backend/v1/workouts/from-program', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 401) return { kind: 'expired' };
    if (response.status === 429) return { kind: 'limited' };
    if ([400, 403, 404, 409, 422].includes(response.status)) return { kind: 'unavailable' };
    if (response.status !== 201) return { kind: 'uncertain' };
    const parsed = created.safeParse(await response.json());
    if (
      !parsed.success ||
      parsed.data.athleteId !== source.athleteId ||
      parsed.data.createdById !== source.athleteId ||
      parsed.data.programAssignmentId !== source.id ||
      parsed.data.programWorkoutId !== programWorkoutId
    )
      return { kind: 'uncertain' };
    sessionStorage.removeItem(slot);
    return { kind: 'saved', id: parsed.data.id };
  } catch {
    return { kind: 'uncertain' };
  }
}
