import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  onlineManager,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type MutateOptions,
} from '@tanstack/react-query';
import { isWorkoutDetailFor, type WorkoutDetails } from './workout-detail-response';

import { useAuth } from '@/features/auth';
import {
  isMissingMobileReadRoute,
  isSessionExpired,
  mobileReadError,
  MobileSessionExpiredError,
  shouldRetryMobileRead,
  retainPrivateReadDenial,
} from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';
import { reconcileWorkoutOnFocus } from './workout-reconciliation';

import {
  WorkoutWriteFailure,
  useWorkoutWriteFeedback,
  verifyWorkoutWrite,
} from './workout-write-recovery';

export type { WorkoutDetails } from './workout-detail-response';

export type WorkoutTransition = 'start' | 'complete';

export function useWorkoutDetailsQuery(workoutId: string) {
  const { account, getScopedApi, signOut } = useAuth();
  const queryClient = useQueryClient();

  useFocusEffect(
    useCallback(() => {
      void reconcileWorkoutOnFocus(queryClient, account?.id ?? null, workoutId).catch(
        () => undefined,
      );
    }, [queryClient, account?.id, workoutId]),
  );

  const queryKey = accountQueryKeys.workoutDetail(account?.id ?? 'signed-out', workoutId);
  const query = useQuery({
    queryKey,
    enabled: Boolean(account && workoutId),
    queryFn: ({ signal }) =>
      retainPrivateReadDenial(queryClient.getQueryState(queryKey)?.error, async () => {
        const markerKey = accountQueryKeys.me(account?.id ?? 'signed-out');
        const marker = queryClient.getQueryCache().find({ queryKey: markerKey, exact: true });
        const current = () =>
          !signal.aborted &&
          Boolean(account && marker && queryClient.getQueryData(markerKey)) &&
          queryClient.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker;
        const assertCurrent = () => {
          if (!current()) {
            const error = new Error('Workout detail session changed');
            error.name = 'AbortError';
            throw error;
          }
        };
        assertCurrent();
        const api = getScopedApi(current);
        if (!api) throw new Error('Не налаштовано адресу API.');
        const options = { params: { path: { id: workoutId } }, signal };
        let response = await api.GET('/v1/workouts/{id}', options);
        assertCurrent();
        if (isMissingMobileReadRoute(response, '/v1/workouts/' + encodeURIComponent(workoutId))) {
          response = await api.GET('/workouts/{id}', options);
          assertCurrent();
        }
        if (isSessionExpired(response.response.status)) {
          await signOut();
          throw new MobileSessionExpiredError('Сесію завершено.');
        }
        if (
          response.response.status !== 200 ||
          !isWorkoutDetailFor(response.data, account?.id, workoutId)
        ) {
          throw mobileReadError(response.response.status, 'Не вдалося завантажити тренування.');
        }
        // Increment only for a successful canonical GET. A mutation cache update
        // must never satisfy the proof required after an ambiguous write.
        if (current() && account?.id) {
          queryClient.setQueryData<number>(
            accountQueryKeys.workoutDetailRead(account.id, workoutId),
            (previous) => (previous ?? 0) + 1,
          );
        }
        return response.data;
      }),
    retry: shouldRetryMobileRead,
    // Always read canonical state after native background/foreground and reconnect,
    // even inside the default 30-second cache stale window. This is GET-only.
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });

  return {
    ...query,
    captureEditGuard() {
      return captureWorkoutSnapshot(
        queryClient,
        account?.id,
        workoutId,
        query.data,
        query.dataUpdatedAt,
      );
    },
    captureCompletionGuard() {
      return captureWorkoutCompletionGuard(
        queryClient,
        account?.id,
        workoutId,
        query.data,
        query.dataUpdatedAt,
      );
    },
    canonicalReadVersion: account?.id
      ? (queryClient.getQueryData<number>(
          accountQueryKeys.workoutDetailRead(account.id, workoutId),
        ) ?? 0)
      : 0,
  };
}

/** Snapshot identity and read proof are captured at review time. A refreshed,
 * removed or replaced session/cache entry requires a new explicit review. */
export function captureWorkoutCompletionGuard(
  client: QueryClient,
  accountId: string | undefined,
  workoutId: string,
  snapshot: WorkoutDetails | undefined,
  updatedAt: number,
) {
  const current = captureWorkoutSnapshot(client, accountId, workoutId, snapshot, updatedAt);
  return () => snapshot?.status === 'IN_PROGRESS' && current();
}

function captureWorkoutSnapshot(
  client: QueryClient,
  accountId: string | undefined,
  workoutId: string,
  snapshot: WorkoutDetails | undefined,
  updatedAt: number,
) {
  const markerKey = accountQueryKeys.me(accountId ?? 'signed-out');
  const detailKey = accountQueryKeys.workoutDetail(accountId ?? 'signed-out', workoutId);
  const readKey = accountQueryKeys.workoutDetailRead(accountId ?? 'signed-out', workoutId);
  const marker = client.getQueryCache().find({ queryKey: markerKey, exact: true });
  const entry = client.getQueryCache().find({ queryKey: detailKey, exact: true });
  const version = client.getQueryData<number>(readKey);
  return () => {
    const state = client.getQueryState<WorkoutDetails>(detailKey);
    return Boolean(
      accountId &&
      marker &&
      entry &&
      snapshot?.athleteId === accountId &&
      snapshot.id === workoutId &&
      client.getQueryData(markerKey) &&
      client.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker &&
      client.getQueryCache().find({ queryKey: detailKey, exact: true }) === entry &&
      state?.status === 'success' &&
      !state.isInvalidated &&
      state.fetchStatus === 'idle' &&
      state.data === snapshot &&
      state.dataUpdatedAt === updatedAt &&
      client.getQueryData<number>(readKey) === version,
    );
  };
}

type TransitionRequest = {
  action: WorkoutTransition;
  accountId: string;
  workoutId: string;
  online: boolean;
  isCurrent: () => boolean;
  unchanged: () => boolean;
  canSend: () => boolean;
};

export function useWorkoutTransition(workoutId: string, readVersion?: number) {
  const { account, getScopedApi, signOut } = useAuth();
  const queryClient = useQueryClient();
  const retryAt = useRef(0);
  const accountId = account?.id ?? 'signed-out';
  const markerKey = accountQueryKeys.me(accountId);
  const marker = queryClient.getQueryCache().find({ queryKey: markerKey, exact: true });
  const current = () =>
    Boolean(
      account &&
      marker &&
      queryClient.getQueryData(markerKey) &&
      queryClient.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker,
    );
  const version = () =>
    queryClient.getQueryData<number>(accountQueryKeys.workoutDetailRead(accountId, workoutId)) ?? 0;
  const mutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: async (request: TransitionRequest): Promise<WorkoutDetails> => {
      const { action, workoutId, isCurrent, unchanged, canSend } = request;
      if (!request.online || !onlineManager.isOnline()) throw new WorkoutWriteFailure('offline');
      if (!isCurrent()) throw new WorkoutWriteFailure('session');
      const allowed = () => isCurrent() && onlineManager.isOnline() && unchanged() && canSend();
      if (!allowed()) throw new WorkoutWriteFailure('conflict', version());
      const api = getScopedApi(allowed);
      if (!api) throw new WorkoutWriteFailure('unavailable');
      const params = { path: { id: workoutId } };
      return verifyWorkoutWrite({
        queryClient,
        ownerId: request.accountId,
        workoutId,
        current: isCurrent,
        signOut,
        retryAt,
        send: () =>
          action === 'start'
            ? api.POST('/v1/workouts/{id}/start', { params })
            : api.POST('/v1/workouts/{id}/complete', { params }),
        // A concurrent refresh may already have advanced the workout.
        matches: (result) =>
          unchanged() && result.status === (action === 'start' ? 'IN_PROGRESS' : 'COMPLETED'),
      });
    },
    onSuccess: (workout, request) => {
      if (!request.isCurrent() || !request.unchanged()) return;
      queryClient.setQueryData(
        accountQueryKeys.workoutDetail(request.accountId, request.workoutId),
        workout,
      );
      void queryClient.invalidateQueries({
        queryKey: accountQueryKeys.workouts(request.accountId),
      });
    },
  });
  const feedback = useWorkoutWriteFeedback(
    mutation.error,
    mutation.reset,
    readVersion ?? version(),
    retryAt,
  );
  return {
    ...feedback,
    isPending: mutation.isPending,
    isError: mutation.isError,
    isSuccess: mutation.isSuccess,
    error: mutation.error,
    mutate(
      action: WorkoutTransition,
      options?: MutateOptions<WorkoutDetails, Error, TransitionRequest> & {
        canSend?: () => boolean;
      },
    ) {
      const { canSend, ...callbacks } = options ?? {};
      const state = queryClient.getQueryState<WorkoutDetails>(
        accountQueryKeys.workoutDetail(accountId, workoutId),
      );
      const unchanged = captureWorkoutSnapshot(
        queryClient,
        accountId,
        workoutId,
        state?.data,
        state?.dataUpdatedAt ?? 0,
      );
      const expected = action === 'start' ? 'PLANNED' : 'IN_PROGRESS';
      mutation.mutate(
        {
          action,
          accountId,
          workoutId,
          isCurrent: current,
          online: onlineManager.isOnline(),
          unchanged,
          canSend: () => state?.data?.status === expected && (canSend?.() ?? true),
        },
        callbacks,
      );
    },
  };
}
