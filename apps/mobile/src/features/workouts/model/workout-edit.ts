import { useEffect, useRef } from 'react';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import { classifyHttpFailure, parseRetryAfterSeconds } from '@ovranto/api-client';
import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { workoutTitleError } from '../lib/workout-edit-policy';
import type { WorkoutDetails } from './workout-details-query';
import { accountQueryKeys } from '@/shared/api/query-client';

type Failure =
  | 'offline'
  | 'session'
  | 'unavailable'
  | 'forbidden'
  | 'validation'
  | 'conflict'
  | 'throttled'
  | 'server'
  | 'unconfirmed';

class EditFailure extends Error {
  constructor(
    readonly code: Failure,
    readonly readVersion?: number,
    readonly seconds = 0,
  ) {
    super(code);
  }
}

type Options = { canSend: () => boolean; onSettled: () => void };
type Request = {
  change: { kind: 'rename'; title: string } | { kind: 'cancel' };
  workoutId: string;
  ownerId: string;
  current: () => boolean;
  online: boolean;
  canSend: () => boolean;
};

function useWorkoutEdit(id: string, readVersion: number) {
  const { account, capabilities, getScopedApi, signOut } = useAuth();
  const queryClient = useQueryClient();
  const retryAt = useRef(0);
  const markerKey = account ? accountQueryKeys.me(account.id) : null;
  const marker =
    markerKey && queryClient.getQueryCache().find({ queryKey: markerKey, exact: true });
  const current = () =>
    Boolean(
      markerKey &&
      marker &&
      queryClient.getQueryData(markerKey) &&
      queryClient.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker,
    );

  const mutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: async (request: Request): Promise<void> => {
      const { change, workoutId, ownerId, current, canSend } = request;
      if (!request.online || !onlineManager.isOnline()) throw new EditFailure('offline');
      if (!account || account.id !== ownerId || !current()) throw new EditFailure('session');
      if (!hasAthleteAccess(capabilities)) throw new EditFailure('forbidden');
      if (change.kind === 'rename' && workoutTitleError(change.title))
        throw new EditFailure('validation');
      const remaining = retryAt.current - Date.now();
      if (remaining > 0) throw new EditFailure('throttled', undefined, Math.ceil(remaining / 1000));
      const detailKey = accountQueryKeys.workoutDetail(ownerId, workoutId);
      const readKey = accountQueryKeys.workoutDetailRead(ownerId, workoutId);
      const version = () => queryClient.getQueryData<number>(readKey) ?? 0;
      const allowed = () => current() && onlineManager.isOnline() && canSend();
      if (!allowed()) throw new EditFailure('conflict', version());
      const api = getScopedApi(allowed);
      if (!api) throw new EditFailure('unavailable');

      // A GET already in flight cannot prove the outcome of this write.
      const requireRead = async (code: 'conflict' | 'unconfirmed' | 'server'): Promise<never> => {
        if (!current()) throw new EditFailure('session');
        await queryClient.cancelQueries({ queryKey: detailKey });
        if (!current()) throw new EditFailure('session');
        const before = version();
        void queryClient.invalidateQueries({ queryKey: detailKey, refetchType: 'none' });
        void queryClient.invalidateQueries({
          queryKey: accountQueryKeys.workouts(ownerId),
          refetchType: 'none',
        });
        throw new EditFailure(code, before);
      };
      const params = { path: { id: workoutId } };
      let response;
      try {
        response =
          change.kind === 'rename'
            ? await api.PATCH('/v1/workouts/{id}', { params, body: { title: change.title } })
            : await api.POST('/v1/workouts/{id}/cancel', { params });
      } catch {
        return requireRead('unconfirmed');
      }
      if (!current()) throw new EditFailure('session');
      const { status, headers } = response.response;
      if (status !== 200) {
        // These endpoints also use 400 when the workout is no longer editable.
        const kind = status === 400 ? 'conflict' : classifyHttpFailure(status);
        switch (kind) {
          case 'unauthenticated':
            await signOut();
            throw new EditFailure('session');
          case 'throttled': {
            const seconds = parseRetryAfterSeconds(headers.get('Retry-After')) ?? 60;
            retryAt.current = Date.now() + seconds * 1000;
            throw new EditFailure('throttled', undefined, seconds);
          }
          case 'forbidden':
          case 'validation':
            throw new EditFailure(kind);
          case 'not-found':
          case 'conflict':
            return requireRead('conflict');
          case 'server':
            return requireRead('server');
          default:
            return requireRead('unconfirmed');
        }
      }
      const workout: WorkoutDetails | undefined = response.data;
      if (
        !workout ||
        workout.id !== workoutId ||
        workout.athleteId !== ownerId ||
        typeof workout.title !== 'string' ||
        !Array.isArray(workout.exercises) ||
        workout.exercises.some((exercise) => !Array.isArray(exercise?.sets)) ||
        (change.kind === 'cancel'
          ? workout.status !== 'CANCELLED'
          : workout.status !== 'PLANNED' || workout.title !== change.title)
      ) {
        return requireRead('unconfirmed');
      }
      await queryClient.cancelQueries({ queryKey: detailKey });
      if (!current()) return;
      queryClient.setQueryData(detailKey, workout);
      void queryClient.invalidateQueries({ queryKey: accountQueryKeys.workouts(account.id) });
    },
  });
  const { error, reset } = mutation;
  const failure = error instanceof EditFailure ? error : error ? new EditFailure('session') : null;
  const needsRead = failure?.readVersion !== undefined && readVersion <= failure.readVersion;
  const limited = failure?.code === 'throttled' && failure.seconds > 0;
  useEffect(() => {
    if (!(error instanceof EditFailure) || error.code !== 'throttled') return;
    const timer = setTimeout(reset, Math.max(0, retryAt.current - Date.now()));
    return () => clearTimeout(timer);
  }, [error, reset]);

  return {
    isPending: mutation.isPending,
    limited,
    needsRead,
    failure: failure?.readVersion !== undefined && !needsRead ? null : failure,
    send(change: Request['change'], { canSend, onSettled }: Options) {
      mutation.mutate(
        {
          change,
          workoutId: id,
          ownerId: account?.id ?? '',
          current,
          online: onlineManager.isOnline(),
          canSend,
        },
        { onSettled },
      );
    },
  };
}

export function useUpdateWorkoutTitle(workoutId: string, readVersion = 0) {
  const { send, ...state } = useWorkoutEdit(workoutId, readVersion);
  return {
    ...state,
    mutate: (title: string, options: Options) =>
      send({ kind: 'rename', title: title.trim() }, options),
  };
}

export function useCancelWorkout(workoutId: string, readVersion = 0) {
  const { send, ...state } = useWorkoutEdit(workoutId, readVersion);
  return {
    ...state,
    mutate: (_: undefined, options: Options) => send({ kind: 'cancel' }, options),
  };
}
