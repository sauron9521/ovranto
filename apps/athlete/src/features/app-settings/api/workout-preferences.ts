import { isRestDuration } from '@ovranto/domain';
import { readCompatibleApiRoute, writeCompatibleApiRoute, type paths } from '@ovranto/api-client';
import { onlineManager, queryOptions } from '@tanstack/react-query';

import { readWebAccount } from '@shared/api/account-read';
import { webApi } from '@shared/api/client';

const path = '/users/me/preferences/workouts';
const readPath = '/v1/users/me/preferences/workouts';
export type StoredWorkoutPreferences =
  paths[typeof readPath]['get']['responses'][200]['content']['application/json'];
export type WorkoutPreferencesPatch =
  paths[typeof path]['patch']['requestBody']['content']['application/json'];

export class WorkoutPreferencesError extends Error {
  constructor(
    readonly status?: number,
    readonly scopeChanged = false,
  ) {
    super(scopeChanged ? 'Account changed' : 'Workout preferences request failed');
    this.name = 'WorkoutPreferencesError';
  }
}

function parse(data: unknown): StoredWorkoutPreferences {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new WorkoutPreferencesError();
  }
  const { autoRestTimer, restDurationSeconds } = data as Record<string, unknown>;
  if (
    Object.keys(data).length !== 2 ||
    (autoRestTimer !== null && typeof autoRestTimer !== 'boolean') ||
    (restDurationSeconds !== null && !isRestDuration(restDurationSeconds))
  ) {
    throw new WorkoutPreferencesError();
  }
  return { autoRestTimer, restDurationSeconds };
}

export const workoutPreferencesKey = (accountId: string) =>
  ['profile', 'workout-preferences', accountId] as const;

/** The protected route supplies the verified owner; recheck the browser
 * session before using a resource (e.g. another tab may have signed in). */
async function verifyOwner(accountId: string, signal?: AbortSignal) {
  const { response, data } = await readWebAccount(signal);
  if (response.status !== 200 || !data) throw new WorkoutPreferencesError(response.status);
  if (data.id !== accountId) throw new WorkoutPreferencesError(undefined, true);
}

export function workoutPreferencesOptions(accountId: string) {
  return queryOptions({
    queryKey: workoutPreferencesKey(accountId),
    queryFn: async ({ signal }) => {
      await verifyOwner(accountId, signal);
      const { response, data } = await readCompatibleApiRoute(readPath, signal, (versioned) =>
        webApi.GET(versioned ? readPath : path, { signal }),
      );
      if (response.status !== 200) throw new WorkoutPreferencesError(response.status);
      await verifyOwner(accountId, signal);
      return parse(data);
    },
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });
}

/** Explicit update with owner verification and a guarded compatibility fallback. */
export async function updateWorkoutPreferences(
  accountId: string,
  body: WorkoutPreferencesPatch,
  isCurrent: () => boolean,
) {
  const assertCurrent = () => {
    if (!isCurrent()) throw new WorkoutPreferencesError(undefined, true);
  };
  assertCurrent();
  await verifyOwner(accountId);
  assertCurrent();
  if (!onlineManager.isOnline()) throw new WorkoutPreferencesError();
  const { response, data } = await writeCompatibleApiRoute(
    'PATCH',
    path,
    async (uri) => {
      if (uri === path) {
        await verifyOwner(accountId);
        assertCurrent();
        if (!onlineManager.isOnline()) throw new WorkoutPreferencesError();
      }
      return webApi.PATCH(uri, { body });
    },
    isCurrent,
  );
  assertCurrent();
  if (response.status !== 200) throw new WorkoutPreferencesError(response.status);
  await verifyOwner(accountId);
  assertCurrent();
  return parse(data);
}
