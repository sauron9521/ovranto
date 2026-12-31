import { useEffect, useRef } from 'react';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { classifyHttpFailure, parseRetryAfterSeconds, type paths } from '@ovranto/api-client';

import { useAuth } from '@/features/auth';
import { isPrivateReadDenied } from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';
import type { WorkoutDetails } from './workout-details-query';
import {
  isUncertainWorkoutSetResponse,
  WorkoutSetOutcomeUnknownError,
} from '../lib/workout-set-write-outcome';
import { reconcileWorkoutAfterUncertainWrite } from './workout-reconciliation';

export { WorkoutSetOutcomeUnknownError } from '../lib/workout-set-write-outcome';

export class WorkoutSetRequestError extends Error {
  constructor(
    readonly code:
      'offline' | 'unconfigured' | 'expired' | 'conflict' | 'failed' | 'forbidden' | 'session',
    readonly readVersionAtFailure = 0,
  ) {
    super(code);
  }
}

export class WorkoutSetRateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('throttled');
    this.name = 'WorkoutSetRateLimitError';
  }
}

type Patch = paths['/v1/workouts/{id}/sets/{setId}']['patch'];
type SetBody = Patch['requestBody']['content']['application/json'];
type SetResponse = Patch['responses'][200]['content']['application/json'];
type Input = { setId: string; body: SetBody };
const integerMetrics = ['actualReps', 'actualDurationSeconds', 'restSeconds', 'rir'] as const;
const decimalMetrics = ['actualWeightKg', 'actualDistanceMeters', 'rpe'] as const;

/** Verify submitted fields and the server's required skipped-set clears. */
function matchesSubmittedValues(body: SetBody, result: SetResponse): boolean {
  if (
    body.status === 'SKIPPED' &&
    (
      [
        'actualReps',
        'actualWeightKg',
        'actualDurationSeconds',
        'actualDistanceMeters',
        'rpe',
        'rir',
      ] as const
    ).some((field) => result[field] !== null)
  ) {
    return false;
  }
  for (const field of integerMetrics) {
    const submitted = body[field];
    if (submitted !== undefined && result[field] !== submitted) return false;
  }
  for (const field of decimalMetrics) {
    const submitted = body[field];
    if (submitted === undefined) continue;
    const received: unknown = result[field];
    if (submitted === null) {
      if (received !== null) return false;
    } else if (
      typeof received !== 'string' ||
      !/^[0-9]+(?:\.[0-9]+)?$/.test(received) ||
      !Number.isFinite(submitted) ||
      Number(received) !== submitted
    ) {
      return false;
    }
  }
  return (
    body.notes === undefined || result.notes === (body.notes === null ? null : body.notes.trim())
  );
}

type Request = Input & {
  ownerId: string;
  workoutId: string;
  online: boolean;
  current: () => boolean;
};

function findActiveSet(
  workout: WorkoutDetails | undefined,
  ownerId: string,
  workoutId: string,
  setId: string,
) {
  if (
    workout?.athleteId !== ownerId ||
    workout.id !== workoutId ||
    workout.status !== 'IN_PROGRESS'
  )
    return;
  for (const exercise of workout.exercises) {
    const set = exercise.sets.find((row) => row.id === setId);
    if (set && set.workoutExerciseId === exercise.id) return set;
  }
}

export function useWorkoutSetMutation(workoutId: string) {
  const { account, getScopedApi, signOut } = useAuth();
  const queryClient = useQueryClient();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const ownerId = account?.id ?? '';
  const markerKey = accountQueryKeys.me(ownerId);
  const marker = queryClient.getQueryCache().find({ queryKey: markerKey, exact: true });
  // A same-ID sign-in creates a different verified-account cache entry.
  const current = () =>
    Boolean(
      ownerId &&
      marker &&
      queryClient.getQueryData(markerKey) &&
      queryClient.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker,
    );

  const mutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: async ({
      setId,
      body,
      ownerId,
      workoutId,
      current,
      online,
    }: Request): Promise<SetResponse> => {
      if (!online || !onlineManager.isOnline()) throw new WorkoutSetRequestError('offline');
      if (!mounted.current || !current() || account?.id !== ownerId)
        throw new WorkoutSetRequestError('session');
      const key = accountQueryKeys.workoutDetail(ownerId, workoutId);
      const conflict = () =>
        new WorkoutSetRequestError(
          'conflict',
          queryClient.getQueryData<number>(
            accountQueryKeys.workoutDetailRead(ownerId, workoutId),
          ) ?? 0,
        );
      const denied = () => isPrivateReadDenied(queryClient.getQueryState(key)?.error);
      if (denied()) throw conflict();
      const target = () =>
        findActiveSet(queryClient.getQueryData<WorkoutDetails>(key), ownerId, workoutId, setId);
      const expected = body.expectedRevision;
      const original = target();
      if (
        !original ||
        expected === undefined ||
        !Number.isSafeInteger(expected) ||
        expected < 0 ||
        original.revision !== expected
      )
        throw conflict();
      const allowed = () =>
        mounted.current &&
        current() &&
        onlineManager.isOnline() &&
        !denied() &&
        target()?.revision === expected;
      const api = getScopedApi(allowed);
      if (!api) throw new WorkoutSetRequestError('unconfigured');
      let response;
      try {
        response = await api.PATCH('/v1/workouts/{id}/sets/{setId}', {
          params: { path: { id: workoutId, setId } },
          body,
        });
      } catch {
        if (!current()) throw new WorkoutSetRequestError('session');
        throw new WorkoutSetOutcomeUnknownError();
      }
      if (!current()) throw new WorkoutSetRequestError('session');
      const { status, headers } = response.response;
      const kind = classifyHttpFailure(status);
      if (kind === 'unauthenticated') {
        await signOut();
        throw new WorkoutSetRequestError('expired');
      }
      if (kind === 'throttled')
        throw new WorkoutSetRateLimitError(
          parseRetryAfterSeconds(headers.get('Retry-After')) ?? 60,
        );
      if (kind === 'conflict' || kind === 'not-found') {
        // A missing set or workout also requires a newer canonical read.
        // Only a read started after this response can release the write lock.
        await queryClient.cancelQueries({ queryKey: key, exact: true });
        if (!current()) throw new WorkoutSetRequestError('session');
        void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
        throw conflict();
      }
      if (kind === 'forbidden') throw new WorkoutSetRequestError('forbidden');
      const updated = response.data;
      // The database increments the revision exactly once per successful PATCH.
      const matches =
        updated?.id === setId &&
        updated.workoutExerciseId === original.workoutExerciseId &&
        updated.status === body.status &&
        updated.revision === expected + 1 &&
        matchesSubmittedValues(body, updated);
      if (isUncertainWorkoutSetResponse(status, matches)) throw new WorkoutSetOutcomeUnknownError();
      if (status !== 200 || !updated) throw new WorkoutSetRequestError('failed');

      // A successful PATCH cannot supersede a denied canonical GET.
      // Leave any existing denial and read proof intact.
      if (denied()) throw conflict();
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      if (!current()) throw new WorkoutSetRequestError('session');
      if (denied()) throw conflict();
      // A newer GET can win the race while the PATCH response is in transit.
      const latest = target();
      if (
        !latest ||
        latest.workoutExerciseId !== original.workoutExerciseId ||
        latest.revision !== expected
      ) {
        if (
          latest?.revision === updated.revision &&
          latest.status === updated.status &&
          latest.workoutExerciseId === updated.workoutExerciseId &&
          matchesSubmittedValues(body, latest)
        ) {
          void queryClient.invalidateQueries({ queryKey: accountQueryKeys.workouts(ownerId) });
          return latest;
        }
        throw new WorkoutSetOutcomeUnknownError();
      }
      queryClient.setQueryData<WorkoutDetails>(
        key,
        (workout) =>
          workout && {
            ...workout,
            exercises: workout.exercises.map((exercise) =>
              exercise.id === updated.workoutExerciseId
                ? {
                    ...exercise,
                    sets: exercise.sets.map((set) => (set.id === setId ? updated : set)),
                  }
                : exercise,
            ),
          },
      );
      void queryClient.invalidateQueries({ queryKey: accountQueryKeys.workouts(ownerId) });
      return updated;
    },
    onError: async (error, { ownerId, workoutId, current }) => {
      if (!(error instanceof WorkoutSetOutcomeUnknownError) || !current()) return;
      try {
        error.canonicalStateVerified = await reconcileWorkoutAfterUncertainWrite(
          queryClient,
          ownerId,
          workoutId,
          current,
        );
      } catch {
        error.canonicalStateVerified = false;
      }
      if (current()) {
        error.readVersionAtFailure =
          queryClient.getQueryData<number>(
            accountQueryKeys.workoutDetailRead(ownerId, workoutId),
          ) ?? 0;
      }
    },
  });

  return {
    isPending: mutation.isPending,
    isError: mutation.isError,
    error: mutation.error,
    reset: mutation.reset,
    async mutateAsync(input: Input) {
      const updated = await mutation.mutateAsync({
        ...input,
        ownerId,
        workoutId,
        current,
        online: onlineManager.isOnline(),
      });
      if (!current() || !mounted.current) throw new WorkoutSetRequestError('session');
      if (
        isPrivateReadDenied(
          queryClient.getQueryState(accountQueryKeys.workoutDetail(ownerId, workoutId))?.error,
        )
      ) {
        throw new WorkoutSetRequestError(
          'conflict',
          queryClient.getQueryData<number>(
            accountQueryKeys.workoutDetailRead(ownerId, workoutId),
          ) ?? 0,
        );
      }
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => undefined,
        );
      }
      return updated;
    },
  };
}
