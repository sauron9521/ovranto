import type { QueryClient } from '@tanstack/react-query';

import { isPrivateReadDenied } from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';

/** The list and calendar share GET /workouts. On a denial, other cached
 * projections need a fresh read; detail queries are separate resources. */
export function resetDeniedWorkoutSummaries(
  client: QueryClient,
  ownerId: string,
  queryKey: readonly string[],
  error: unknown,
) {
  if (!isPrivateReadDenied(error)) return;
  const scope = accountQueryKeys.workouts(ownerId);
  void client.resetQueries({
    queryKey: scope,
    predicate: (query) => {
      const key = query.queryKey;
      const isSummary =
        (key.length === scope.length + 1 &&
          ['ALL', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].some(
            (filter) => key[scope.length] === filter,
          )) ||
        (key.length === scope.length + 3 && key[scope.length] === 'calendar');
      const isCurrent =
        key.length === queryKey.length && queryKey.every((part, index) => key[index] === part);
      return isSummary && !isCurrent && query.state.data !== undefined;
    },
  });
}
