'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useContext } from 'react';

import { RestConfirmation } from '../model/rest-confirmation';
import { webApi } from '@shared/api/client';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import {
  getWorkoutSetSubmitError,
  isWorkoutSetRevision,
  matchesWorkoutSetWrite,
  type WorkoutSetData,
  type WorkoutSetPayload,
} from '../lib/workout-set-form';
import type { WorkoutDetailsData } from '../lib/workout-details';
import { workoutQueryKeys } from '../lib/workout-query-keys';

export class WorkoutSetMutationError extends Error {
  constructor(
    readonly status?: number,
    readonly needsReview = false,
    readonly latest?: WorkoutSetData,
  ) {
    super(getWorkoutSetSubmitError(status));
    this.name = 'WorkoutSetMutationError';
  }
}

type UpdateWorkoutSetInput = { setId: string; body: WorkoutSetPayload };

export function useUpdateWorkoutSetMutation(workoutId: string) {
  const queryClient = useQueryClient();
  const onError = useAuthFailure();
  const confirmed = useContext(RestConfirmation);
  const key = workoutQueryKeys.detail(workoutId);

  // Capture the cache entry itself so a late response after logout/cache clear
  // cannot publish private data into a new browser session.
  function scope() {
    const marker = queryClient.getQueryCache().find({ queryKey: key, exact: true });
    const owner = queryClient.getQueryData<WorkoutDetailsData>(key)?.athleteId;
    return {
      owner,
      current: () =>
        Boolean(
          marker &&
          owner &&
          queryClient.getQueryCache().find({ queryKey: key, exact: true }) === marker &&
          queryClient.getQueryData<WorkoutDetailsData>(key)?.athleteId === owner,
        ),
    };
  }

  function publish(set: WorkoutSetData) {
    queryClient.setQueryData<WorkoutDetailsData>(key, (current) => {
      if (!current) return current;
      return {
        ...current,
        exercises: current.exercises.map((exercise) => ({
          ...exercise,
          sets: exercise.sets.map((item) =>
            item.id === set.id && item.revision <= set.revision ? set : item,
          ),
        })),
      };
    });
  }

  async function readLatest(setId: string, attempt: ReturnType<typeof scope>) {
    if (!attempt.current()) return undefined;
    try {
      // Read directly rather than putting a failed refresh into the details
      // query's error state, which would unmount the unsaved editor.
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      if (!attempt.current()) return undefined;
      const { response, data } = await webApi.GET('/v1/workouts/{id}', {
        params: { path: { id: workoutId } },
      });
      if (!attempt.current()) return undefined;
      if (response.status === 401) {
        onError({ status: 401 });
        return undefined;
      }
      if (
        response.status !== 200 ||
        data?.id !== workoutId ||
        data.athleteId !== attempt.owner ||
        data.status !== 'IN_PROGRESS'
      )
        return undefined;
      const latest = data.exercises
        .flatMap((exercise) => exercise.sets)
        .find((set) => set.id === setId);
      if (!latest || !isWorkoutSetRevision(latest.revision)) return undefined;
      const current = queryClient
        .getQueryData<WorkoutDetailsData>(key)
        ?.exercises.flatMap((exercise) => exercise.sets)
        .find((set) => set.id === setId);
      if (current && current.revision > latest.revision) return undefined;
      publish(latest);
      return latest;
    } catch {
      return undefined;
    }
  }

  const mutation = useMutation<WorkoutSetData, WorkoutSetMutationError, UpdateWorkoutSetInput>({
    mutationFn: async ({ setId, body }) => {
      const attempt = scope();
      if (!attempt.current() || !isWorkoutSetRevision(body.expectedRevision))
        throw new WorkoutSetMutationError(undefined, true);
      let status: number | undefined;
      let saved: WorkoutSetData | undefined;
      try {
        const { data, response } = await webApi.PATCH('/v1/workouts/{id}/sets/{setId}', {
          params: { path: { id: workoutId, setId } },
          body,
        });
        status = response.status;
        if (
          response.status === 200 &&
          data?.id === setId &&
          data.status === body.status &&
          data.revision === body.expectedRevision + 1
        )
          saved = data;
      } catch {
        // A transport failure may have happened after the commit.
      }
      if (!attempt.current()) throw new WorkoutSetMutationError(undefined, true);
      const acknowledged = Boolean(saved);
      if (!saved) {
        if (
          status !== undefined &&
          status !== 200 &&
          status !== 409 &&
          status !== 408 &&
          status < 500
        )
          throw new WorkoutSetMutationError(status);
        const latest = await readLatest(setId, attempt);
        // A 409 is an explicit conflict even when another writer saved identical values.
        if (status !== 409 && latest && matchesWorkoutSetWrite(latest, body)) saved = latest;
        else throw new WorkoutSetMutationError(status, true, latest);
      }
      if (!attempt.current()) throw new WorkoutSetMutationError(undefined, true);
      if (acknowledged) publish(saved);
      confirmed?.(saved);
      void queryClient.invalidateQueries({
        queryKey: workoutQueryKeys.lists(),
        refetchType: 'none',
      });
      // A successful PATCH supplies the canonical set. Only a direct
      // acknowledgement requires the normal background detail refresh.
      if (acknowledged) void queryClient.invalidateQueries({ queryKey: key, exact: true });
      return saved;
    },
    onError,
    networkMode: 'always',
    retry: false,
  });

  return { ...mutation, refreshSet: (setId: string) => readLatest(setId, scope()) };
}
