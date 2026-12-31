import type { QueryClient } from '@tanstack/react-query';

import { isPrivateReadDenied, MobileAccessDeniedError } from '@/shared/api/api-error-policy';

/** A role denial may cover all analytics. A hidden resource only covers its
 * own periods. Cached siblings must request fresh data before being shown. */
export function resetDeniedProgressSiblings(
  client: QueryClient,
  scope: readonly string[],
  queryKey: readonly string[],
  error: Error,
) {
  if (!isPrivateReadDenied(error)) return;

  const roleDenied = error instanceof MobileAccessDeniedError;
  void client.resetQueries({
    queryKey: roleDenied ? scope.slice(0, 2) : scope,
    predicate: (query) => {
      const key = query.queryKey;
      const isProgress =
        (key[2] === 'workout-summary' && key.length === 4) ||
        (key[2] === 'exercise-progress' && key.length === 5);
      const isCurrent =
        key.length === queryKey.length && queryKey.every((part, index) => key[index] === part);
      return isProgress && !isCurrent && query.state.data !== undefined;
    },
  });
}
