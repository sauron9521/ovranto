import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/features/auth';
import {
  isMissingMobileReadRoute,
  isPrivateReadDenied,
  isSessionExpired,
  mobileReadError,
  MobileSessionExpiredError,
  shouldRetryMobileRead,
  retainPrivateReadDenial,
} from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';
import { nextWorkoutPage } from '../lib/workouts-pagination';

export type WorkoutFilter = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | undefined;

/** Paginated results are scoped by authenticated account and selected status. */
export function useWorkoutsQuery(status?: WorkoutFilter) {
  const { account, getApi, signOut } = useAuth();

  const client = useQueryClient();
  const scope = accountQueryKeys.workouts(account?.id ?? 'signed-out');
  const queryKey = [...scope, status ?? 'ALL'];

  return useInfiniteQuery({
    queryKey,
    enabled: Boolean(account),
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) =>
      retainPrivateReadDenial(client.getQueryState(queryKey)?.error, async () => {
        const api = getApi();
        if (!api) throw new Error('Не налаштовано адресу API.');

        const options = {
          params: { query: { page: pageParam, limit: 20, view: 'summary' as const, status } },
          signal,
        };
        let response = await api.GET('/v1/workouts', options);
        if (!signal.aborted && isMissingMobileReadRoute(response, '/v1/workouts')) {
          response = await api.GET('/workouts', options);
        }

        if (signal.aborted) {
          const error = new Error('Workout list read cancelled');
          error.name = 'AbortError';
          throw error;
        }

        if (isSessionExpired(response.response.status)) {
          await signOut();
          throw new MobileSessionExpiredError('Термін сесії минув. Увійдіть повторно.');
        }

        if (response.response.status !== 200 || !response.data) {
          const error = mobileReadError(
            response.response.status,
            'Не вдалося завантажити тренування.',
          );
          if (isPrivateReadDenied(error)) {
            // Other status filters share the same private list endpoint. Remove
            // their cached projections before they can be reopened (active
            // observers refetch; inactive filters stay empty until opened).
            void client.resetQueries({
              queryKey: scope,
              predicate: (query) =>
                query.queryKey.length === queryKey.length &&
                query.queryKey[scope.length] !== queryKey[scope.length] &&
                query.state.data !== undefined,
            });
          }
          throw error;
        }

        return response.data;
      }),
    getNextPageParam: (page, _pages, lastPageParam) => nextWorkoutPage(page, lastPageParam),
    retry: shouldRetryMobileRead,
  });
}
