import {
  focusManager,
  onlineManager,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { z } from 'zod';

import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { nextAssignmentPage } from '../lib/assignment-pagination';
import { accountQueryKeys } from '@/shared/api/query-client';
import {
  isMissingMobileReadRoute,
  mobileReadError,
  MobileSessionExpiredError,
  shouldRetryMobileRead,
  retainPrivateReadDenial,
} from '@/shared/api/api-error-policy';
import { createProgramWorkoutAttempts } from '../lib/program-workout-attempt';
import { programWorkoutAttemptStorage } from './program-workout-attempt-storage';

const attempts = createProgramWorkoutAttempts(
  programWorkoutAttemptStorage,
  (value) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value),
  () => `mobile-${randomUUID()}`,
);

class SessionExpiredError extends Error {}

function useProgramsApi() {
  const { account, capabilities, getApi, getScopedApi, signOut } = useAuth();
  return { account, capabilities, getApi, getScopedApi, signOut };
}

export function useProgramAssignments() {
  const { account, capabilities, getApi, signOut } = useProgramsApi();
  const client = useQueryClient();
  const queryKey = [...accountQueryKeys.all, account?.id ?? 'signed-out', 'program-assignments'];
  return useInfiniteQuery({
    queryKey,
    enabled: hasAthleteAccess(capabilities),
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) =>
      retainPrivateReadDenial(client.getQueryState(queryKey)?.error, async () => {
        const api = getApi();
        if (!api) throw new Error('Немає доступу до API.');
        const options = {
          params: {
            query: {
              page: pageParam,
              limit: 20,
              status: 'ACTIVE' as const,
              view: 'summary' as const,
            },
          },
          signal,
        };
        let response = await api.GET('/v1/training-programs/assignments', options);
        if (
          !signal.aborted &&
          isMissingMobileReadRoute(response, '/v1/training-programs/assignments')
        ) {
          response = await api.GET('/training-programs/assignments', options);
        }
        if (signal.aborted) {
          const error = new Error('Assignment read cancelled');
          error.name = 'AbortError';
          throw error;
        }
        if (response.response.status === 401) {
          await signOut();
          throw new MobileSessionExpiredError();
        }
        if (response.response.status !== 200 || !response.data) {
          throw mobileReadError(response.response.status, 'Не вдалося завантажити програми.');
        }
        return response.data;
      }),
    getNextPageParam: (page, _pages, lastPageParam) =>
      nextAssignmentPage(lastPageParam, page.meta.totalPages),
    retry: shouldRetryMobileRead,
  });
}

export function useProgramAssignment(id: string) {
  const { account, capabilities, getApi, signOut } = useProgramsApi();
  return useQuery({
    queryKey: [...accountQueryKeys.all, account?.id ?? 'signed-out', 'program-assignment', id],
    enabled: hasAthleteAccess(capabilities) && Boolean(id),
    queryFn: async ({ signal }) => {
      const api = getApi();
      if (!api) throw new Error('Немає доступу до API.');
      const options = { params: { path: { assignmentId: id } }, signal };
      let response = await api.GET('/v1/training-programs/assignments/{assignmentId}', options);
      if (
        !signal.aborted &&
        isMissingMobileReadRoute(
          response,
          `/v1/training-programs/assignments/${encodeURIComponent(id)}`,
        )
      ) {
        response = await api.GET('/training-programs/assignments/{assignmentId}', options);
      }
      if (signal.aborted) {
        const error = new Error('Assignment read cancelled');
        error.name = 'AbortError';
        throw error;
      }
      if (response.response.status === 401) {
        await signOut();
        throw new MobileSessionExpiredError();
      }
      if (response.response.status !== 200 || !response.data) {
        throw mobileReadError(response.response.status, 'Не вдалося відкрити програму.');
      }
      return response.data;
    },
    retry: shouldRetryMobileRead,
  });
}

export function useCreateWorkoutFromProgram(assignmentId: string) {
  const { account, capabilities, getScopedApi, signOut } = useProgramsApi();
  const queryClient = useQueryClient();
  const ownerId = account?.id;
  const accountKey = accountQueryKeys.me(ownerId ?? 'signed-out');
  const epoch = queryClient.getQueryCache().find({ queryKey: accountKey, exact: true });
  const isCurrent = () =>
    Boolean(
      ownerId &&
      hasAthleteAccess(capabilities) &&
      epoch &&
      queryClient.getQueryCache().find({ queryKey: accountKey, exact: true }) === epoch &&
      queryClient.getQueryData<{ id: string }>(accountKey)?.id === ownerId &&
      focusManager.isFocused(),
    );
  const canSend = () => isCurrent() && onlineManager.isOnline();

  const mutation = useMutation({
    mutationFn: async (programWorkoutId: string) => {
      if (!onlineManager.isOnline()) throw new Error('Немає мережі. Тренування не створено.');
      if (!ownerId || !hasAthleteAccess(capabilities)) {
        throw new Error('Створення тренувань із програми доступне лише спортсмену.');
      }
      // Capture the session revision before any asynchronous storage access.
      const api = getScopedApi(canSend);
      const backend = process.env.EXPO_PUBLIC_API_URL?.trim();
      if (!api || !backend || !canSend()) throw new Error('Немає доступу до API.');

      const result = await attempts.run(
        { backend, ownerId, assignmentId, programWorkoutId },
        canSend,
        async (key) => {
          const response = await api
            .POST('/v1/workouts/from-program', {
              body: { assignmentId, programWorkoutId },
              headers: { 'Idempotency-Key': key },
            })
            .catch(() => {
              throw new Error(
                'Не вдалося підтвердити створення тренування. Повторіть цю саму дію.',
              );
            });
          if (!isCurrent()) throw new Error('Сесію змінено.');
          if (response.response.status === 401) {
            await signOut();
            throw new SessionExpiredError('Сесію завершено.');
          }
          const row = response.data;
          if (
            response.response.status !== 201 ||
            !row ||
            !z.uuid().safeParse(row.id).success ||
            row.athleteId !== ownerId ||
            row.createdById !== ownerId ||
            row.programAssignmentId !== assignmentId ||
            row.programWorkoutId !== programWorkoutId ||
            !['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(row.status)
          ) {
            throw new Error(
              response.response.status === 409
                ? 'Конфлікт створення тренування. Перевірте список тренувань.'
                : 'Не вдалося підтвердити створення тренування. Повторіть цю саму дію.',
            );
          }
          return row;
        },
      );
      if (!isCurrent()) throw new Error('Сесію змінено.');
      void queryClient.invalidateQueries({ queryKey: accountQueryKeys.workouts(ownerId) });
      return result;
    },
    networkMode: 'always',
    retry: false,
  });

  return { ...mutation, isCurrent };
}
