import { parseDraftSchedule, type DraftSchedule } from '@/shared/lib/program-draft-schedule';

export type DraftWriteScope = Pick<DraftSchedule, 'programId' | 'id'>;
export type DraftWriteFailure = {
  kind: 'invalid' | 'conflict' | 'unavailable' | 'rate_limited' | 'unauthenticated' | 'uncertain';
};
export type DraftScheduleWriteResult =
  { kind: 'saved'; schedule: DraftSchedule; workoutId: string | null } | DraftWriteFailure;

export function draftWorkoutsPath({ programId, id }: DraftWriteScope) {
  return `/backend/v1/training-programs/${programId}/versions/${id}/workouts`;
}

export async function requestDraftSchedule(
  scope: DraftWriteScope,
  path: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body: object | undefined,
  send: typeof fetch,
  confirm: (payload: unknown) => boolean = () => true,
): Promise<{ kind: 'ready'; schedule: DraftSchedule } | DraftWriteFailure> {
  try {
    const response = await send(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
      headers: body
        ? { accept: 'application/json', 'content-type': 'application/json' }
        : { accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403 || response.status === 404) return { kind: 'unavailable' };
    if (response.status === 409) return { kind: 'conflict' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if (response.status === 400 || response.status === 422) return { kind: 'invalid' };
    if (response.status !== (method === 'POST' ? 201 : 200)) return { kind: 'uncertain' };
    const payload: unknown = await response.json();
    const schedule = parseDraftSchedule(payload, scope.programId, scope.id);
    if (!confirm(payload)) return { kind: 'uncertain' };
    return schedule ? { kind: 'ready', schedule } : { kind: 'uncertain' };
  } catch {
    // A transport or payload error can follow a committed write.
    return { kind: 'uncertain' };
  }
}
