import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import type { ProgressRange } from './workout-summary-query';
import { accountQueryKeys } from '@/shared/api/query-client';

import {
  isMissingMobileReadRoute,
  mobileReadError,
  MobileSessionExpiredError,
  retainPrivateReadDenial,
  shouldRetryMobileRead,
} from '@/shared/api/api-error-policy';
import { resetDeniedProgressSiblings } from './progress-read-policy';

/** Exercise analytics are never shared between accounts or exercise identifiers. */
export function useExerciseProgress(exerciseId: string, range: ProgressRange) {
  const { account, capabilities, getApi, signOut } = useAuth();

  const client = useQueryClient();
  const scope = [
    ...accountQueryKeys.all,
    account?.id ?? 'signed-out',
    'exercise-progress',
    exerciseId,
  ];
  const queryKey = [...scope, range];

  return useQuery({
    queryKey,
    enabled: hasAthleteAccess(capabilities) && Boolean(exerciseId),
    queryFn: ({ signal }) =>
      retainPrivateReadDenial(client.getQueryState(queryKey)?.error, async () => {
        const api = getApi();
        if (!api) throw new Error('Немає доступу до API.');

        const options = {
          params: { path: { exerciseId }, query: { range } },
          signal,
        };
        let response = await api.GET('/v1/workout-analytics/exercises/{exerciseId}', options);
        if (
          !signal.aborted &&
          isMissingMobileReadRoute(
            response,
            '/v1/workout-analytics/exercises/' + encodeURIComponent(exerciseId),
          )
        ) {
          response = await api.GET('/workout-analytics/exercises/{exerciseId}', options);
        }

        if (signal.aborted) {
          const error = new Error('Progress read cancelled');
          error.name = 'AbortError';
          throw error;
        }
        if (response.response.status === 401) {
          await signOut();
          throw new MobileSessionExpiredError('Сесію завершено.');
        }
        if (response.response.status !== 200 || !response.data) {
          const error = mobileReadError(
            response.response.status,
            'Не вдалося завантажити прогрес вправи.',
          );
          resetDeniedProgressSiblings(client, scope, queryKey, error);
          throw error;
        }
        return response.data;
      }),
    retry: shouldRetryMobileRead,
  });
}
