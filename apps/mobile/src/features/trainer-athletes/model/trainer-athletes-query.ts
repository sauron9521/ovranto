import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/features/auth';
import { hasTrainerAccess } from '@/features/auth/capabilities';
import {
  isMissingMobileReadRoute,
  isSessionExpired,
  mobileReadError,
  MobileSessionExpiredError,
  shouldRetryMobileRead,
  retainPrivateReadDenial,
} from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';

/** Trainer-only active relationships, scoped to the currently authenticated account. */
export function useTrainerAthletes() {
  const { account, capabilities, getApi, signOut } = useAuth();

  const client = useQueryClient();
  const queryKey = [
    ...accountQueryKeys.all,
    account?.id ?? 'signed-out',
    'trainer-athletes',
    'ACTIVE',
  ];
  return useInfiniteQuery({
    queryKey,
    enabled: hasTrainerAccess(capabilities),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      retainPrivateReadDenial(client.getQueryState(queryKey)?.error, async () => {
        const api = getApi();
        if (!api) throw new Error('Не налаштовано адресу API.');

        const options = {
          params: { query: { page: pageParam, limit: 20, status: 'ACTIVE' as const } },
          signal,
        };
        let response = await api.GET('/v1/trainer-athletes', options);
        if (!signal.aborted && isMissingMobileReadRoute(response, '/v1/trainer-athletes')) {
          response = await api.GET('/trainer-athletes', options);
        }

        if (signal.aborted) {
          const error = new Error('Relationship read cancelled');
          error.name = 'AbortError';
          throw error;
        }
        if (isSessionExpired(response.response.status)) {
          await signOut();
          throw new MobileSessionExpiredError('Термін сесії минув. Увійдіть повторно.');
        }

        if (response.response.status !== 200 || !response.data) {
          throw mobileReadError(response.response.status, 'Не вдалося завантажити підопічних.');
        }

        return response.data;
      }),
    getNextPageParam: (page, _pages, lastPageParam) =>
      lastPageParam < page.meta.totalPages ? lastPageParam + 1 : undefined,
    retry: shouldRetryMobileRead,
  });
}
