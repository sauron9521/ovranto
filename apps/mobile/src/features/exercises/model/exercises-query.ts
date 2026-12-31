import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/features/auth';
import {
  isMissingMobileReadRoute,
  isPrivateReadDenied,
  mobileReadError,
  MobileSessionExpiredError,
  retainPrivateReadDenial,
  shouldRetryMobileRead,
} from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';
import { nextExercisePage } from '../lib/exercises-pagination';

export type ExerciseFilters = {
  search: string;
  muscleGroup?: string;
  equipment?: string;
};

function useExerciseReadScope() {
  const { account, getScopedApi, signOut } = useAuth();
  const client = useQueryClient();
  const owner = account?.id ?? 'signed-out';
  const markerKey = accountQueryKeys.me(owner);
  const marker = client.getQueryCache().find({ queryKey: markerKey, exact: true });
  const current = () =>
    Boolean(account && marker && client.getQueryData(markerKey)) &&
    client.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker;
  const readApi = (signal: AbortSignal) => {
    const assertCurrent = () => {
      if (signal.aborted || !current()) {
        const error = new Error('Exercise read scope changed');
        error.name = 'AbortError';
        throw error;
      }
    };
    assertCurrent();
    const api = getScopedApi(() => !signal.aborted && current());
    if (!api) throw new Error('Немає доступу до API.');
    return { api, assertCurrent };
  };
  return { account, owner, client, current, readApi, signOut };
}

/** Taxonomy reads are independently cached per signed-in user. */
export function useExerciseFilters() {
  const { account, owner, client, readApi, signOut } = useExerciseReadScope();
  const scope = [...accountQueryKeys.all, owner, 'exercise-filters'];
  const enabled = Boolean(account);

  async function readTaxonomy(
    resource: 'muscle-groups' | 'equipment',
    signal: AbortSignal,
    failureMessage: string,
  ) {
    const queryKey = [...scope, resource];
    return retainPrivateReadDenial(client.getQueryState(queryKey)?.error, async () => {
      const { api, assertCurrent } = readApi(signal);
      let response = await api.GET(`/v1/exercises/${resource}`, { signal });
      assertCurrent();
      if (isMissingMobileReadRoute(response, `/v1/exercises/${resource}`)) {
        response = await api.GET(`/exercises/${resource}`, { signal });
        assertCurrent();
      }
      if (response.response.status === 401) {
        await signOut();
        throw new MobileSessionExpiredError('Сесію завершено.');
      }
      if (response.response.status !== 200 || !response.data) {
        throw mobileReadError(response.response.status, failureMessage);
      }
      return response.data;
    });
  }

  const muscleGroups = useQuery({
    queryKey: [...scope, 'muscle-groups'],
    enabled,
    queryFn: ({ signal }) =>
      readTaxonomy('muscle-groups', signal, 'Не вдалося завантажити групи м’язів.'),
    retry: shouldRetryMobileRead,
  });
  const equipment = useQuery({
    queryKey: [...scope, 'equipment'],
    enabled,
    queryFn: ({ signal }) =>
      readTaxonomy('equipment', signal, 'Не вдалося завантажити обладнання.'),
    retry: shouldRetryMobileRead,
  });
  return { muscleGroups, equipment };
}

/** Search and taxonomy filters use separate account-scoped infinite-query caches. */
export function useExercisesQuery(filters: ExerciseFilters) {
  const { account, owner, client, current, readApi, signOut } = useExerciseReadScope();
  const scope = [...accountQueryKeys.all, owner, 'exercises'];
  const queryKey = [
    ...scope,
    filters.search,
    filters.muscleGroup ?? 'all-muscles',
    filters.equipment ?? 'all-equipment',
  ];
  const query = useInfiniteQuery({
    queryKey,
    enabled: Boolean(account),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      retainPrivateReadDenial(client.getQueryState(queryKey)?.error, async () => {
        const { api, assertCurrent } = readApi(signal);
        const options = {
          params: {
            query: {
              page: pageParam,
              limit: 20,
              search: filters.search || undefined,
              muscleGroup: filters.muscleGroup,
              equipment: filters.equipment,
            },
          },
          signal,
        };
        let response = await api.GET('/v1/exercises', options);
        assertCurrent();
        if (isMissingMobileReadRoute(response, '/v1/exercises')) {
          response = await api.GET('/exercises', options);
          assertCurrent();
        }
        if (response.response.status === 401) {
          await signOut();
          throw new MobileSessionExpiredError('Сесію завершено.');
        }
        if (response.response.status !== 200 || !response.data) {
          const error = mobileReadError(response.response.status, 'Не вдалося завантажити вправи.');
          if (isPrivateReadDenied(error)) {
            void client.resetQueries({
              queryKey: scope,
              predicate: (other) =>
                other.queryKey.length === queryKey.length &&
                !queryKey.every((part, index) => part === other.queryKey[index]) &&
                other.state.data !== undefined,
            });
          }
          throw error;
        }
        return response.data;
      }),
    getNextPageParam: (page, _pages, lastPageParam) =>
      nextExercisePage(page.meta.totalPages, lastPageParam),
    retry: shouldRetryMobileRead,
  });

  return {
    ...query,
    /** A locally remembered picker label remains authorized only while its
     * original catalog projection and verified account are still current. */
    captureSelection(id: string, name: string) {
      return () => {
        if (!current() || isPrivateReadDenied(client.getQueryState(queryKey)?.error)) return false;
        const data = client.getQueryData<typeof query.data>(queryKey);
        return Boolean(
          data?.pages.some((page) =>
            page.data.some((item) => item.id === id && item.name === name && !item.isArchived),
          ),
        );
      };
    },
  };
}
