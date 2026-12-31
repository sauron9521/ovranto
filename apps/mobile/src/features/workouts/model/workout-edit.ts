import { useRef } from 'react';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  WorkoutWriteFailure,
  useWorkoutWriteFeedback,
  verifyWorkoutWrite,
} from './workout-write-recovery';
import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { workoutTitleError } from '../lib/workout-edit-policy';
import { isPrivateReadDenied } from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';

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
      if (!request.online || !onlineManager.isOnline()) throw new WorkoutWriteFailure('offline');
      if (!account || account.id !== ownerId || !current())
        throw new WorkoutWriteFailure('session');
      if (!hasAthleteAccess(capabilities)) throw new WorkoutWriteFailure('forbidden');
      if (change.kind === 'rename' && workoutTitleError(change.title))
        throw new WorkoutWriteFailure('validation');
      const detailKey = accountQueryKeys.workoutDetail(ownerId, workoutId);
      const readKey = accountQueryKeys.workoutDetailRead(ownerId, workoutId);
      const version = () => queryClient.getQueryData<number>(readKey) ?? 0;
      const denied = () => isPrivateReadDenied(queryClient.getQueryState(detailKey)?.error);
      const allowed = () => current() && onlineManager.isOnline() && !denied() && canSend();
      if (!allowed()) throw new WorkoutWriteFailure('conflict', version());
      const api = getScopedApi(allowed);
      if (!api) throw new WorkoutWriteFailure('unavailable');

      const params = { path: { id: workoutId } };
      const workout = await verifyWorkoutWrite({
        queryClient,
        ownerId,
        workoutId,
        current,
        signOut,
        retryAt,
        send: () =>
          change.kind === 'rename'
            ? api.PATCH('/v1/workouts/{id}', { params, body: { title: change.title } })
            : api.POST('/v1/workouts/{id}/cancel', { params }),
        matches: (result) =>
          change.kind === 'cancel'
            ? result.status === 'CANCELLED'
            : result.status === 'PLANNED' && result.title === change.title,
      });
      if (denied()) throw new WorkoutWriteFailure('unconfirmed', version());
      await queryClient.cancelQueries({ queryKey: detailKey });
      if (!current()) return;
      if (denied()) throw new WorkoutWriteFailure('unconfirmed', version());
      queryClient.setQueryData(detailKey, workout);
      void queryClient.invalidateQueries({ queryKey: accountQueryKeys.workouts(account.id) });
    },
  });
  const feedback = useWorkoutWriteFeedback(mutation.error, mutation.reset, readVersion, retryAt);
  return {
    isPending: mutation.isPending,
    ...feedback,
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
