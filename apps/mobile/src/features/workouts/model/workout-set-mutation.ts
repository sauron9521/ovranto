import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import type { paths } from '@ovranto/api-client';

import { useAuth } from '@/features/auth';
import { accountQueryKeys } from '@/shared/api/query-client';
import type { WorkoutDetails } from './workout-details-query';
import {
  isUncertainWorkoutSetResponse,
  WorkoutSetOutcomeUnknownError,
} from '../lib/workout-set-write-outcome';
import { reconcileWorkoutAfterUncertainWrite } from './workout-reconciliation';

export { WorkoutSetOutcomeUnknownError } from '../lib/workout-set-write-outcome';

export class WorkoutSetRequestError extends Error {
  constructor(readonly code: 'offline' | 'unconfigured' | 'expired' | 'conflict' | 'failed') {
    super(code);
  }
}

export class WorkoutSetRateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('Забагато запитів. Зачекайте перед повторним збереженням.');
    this.name = 'WorkoutSetRateLimitError';
  }
}

type SetBody =
  paths['/workouts/{id}/sets/{setId}']['patch']['requestBody']['content']['application/json'];
type SetResponse =
  paths['/workouts/{id}/sets/{setId}']['patch']['responses'][200]['content']['application/json'];

export function useWorkoutSetMutation(workoutId: string) {
  const { account, getApi, signOut } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ setId, body }: { setId: string; body: SetBody }): Promise<SetResponse> => {
      if (!onlineManager.isOnline()) throw new WorkoutSetRequestError('offline');
      const api = getApi();
      if (!api) throw new WorkoutSetRequestError('unconfigured');
      const patchSet = () =>
        api.PATCH('/v1/workouts/{id}/sets/{setId}', {
          params: { path: { id: workoutId, setId } },
          body,
        });
      let response: Awaited<ReturnType<typeof patchSet>>;
      try {
        response = await patchSet();
      } catch {
        // The request may have reached the server; a lost response is not a rejection.
        // Do not expose transport details or retry this write automatically.
        throw new WorkoutSetOutcomeUnknownError();
      }
      if (response.response.status === 401) {
        await signOut();
        throw new WorkoutSetRequestError('expired');
      }
      if (response.response.status === 429) {
        const retryAfter = Number(response.response.headers.get('retry-after'));
        throw new WorkoutSetRateLimitError(
          Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 60,
        );
      }
      if (isUncertainWorkoutSetResponse(response.response.status, Boolean(response.data))) {
        throw new WorkoutSetOutcomeUnknownError();
      }
      if (response.response.status !== 200 || !response.data) {
        throw new WorkoutSetRequestError(response.response.status === 409 ? 'conflict' : 'failed');
      }
      return response.data;
    },
    networkMode: 'always',
    onError: async (error) => {
      if (!(error instanceof WorkoutSetOutcomeUnknownError)) return;
      try {
        error.canonicalStateVerified = await reconcileWorkoutAfterUncertainWrite(
          queryClient,
          account?.id ?? null,
          workoutId,
        );
      } catch {
        // Reconciliation itself must never turn an unknown write into a new write.
        error.canonicalStateVerified = false;
      } finally {
        // A different GET might have completed while PATCH was in flight.
        // Record the current verified read as the *minimum* proof required
        // before the user can explicitly attempt another write.
        error.readVersionAtFailure = account
          ? (queryClient.getQueryData<number>(
              accountQueryKeys.workoutDetailRead(account.id, workoutId),
            ) ?? 0)
          : 0;
      }
    },
    onSuccess: async (updated) => {
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => undefined,
        );
      }
      if (!account || !queryClient.getQueryData(accountQueryKeys.me(account.id))) return;
      // Do not let a concurrently completing stale GET overwrite the server's
      // successful PATCH response after app resume. GET supports abort signals.
      await queryClient.cancelQueries({
        queryKey: accountQueryKeys.workoutDetail(account.id, workoutId),
        exact: true,
      });
      // Account could be revoked while the cancellation promise is in flight.
      if (!queryClient.getQueryData(accountQueryKeys.me(account.id))) return;
      queryClient.setQueryData<WorkoutDetails>(
        accountQueryKeys.workoutDetail(account.id, workoutId),
        (current) =>
          current
            ? {
                ...current,
                exercises: current.exercises.map((exercise) => ({
                  ...exercise,
                  sets: exercise.sets.map((set) => (set.id === updated.id ? updated : set)),
                })),
              }
            : current,
      );
      void queryClient.invalidateQueries({ queryKey: accountQueryKeys.workouts(account.id) });
    },
    retry: false,
  });
}
