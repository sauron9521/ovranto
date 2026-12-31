import { useEffect, type RefObject } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { classifyHttpFailure, parseRetryAfterSeconds } from '@ovranto/api-client';
import { isPrivateReadDenied } from '@/shared/api/api-error-policy';
import { accountQueryKeys } from '@/shared/api/query-client';
import { isWorkoutDetailFor, type WorkoutDetails } from './workout-detail-response';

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

export class WorkoutWriteFailure extends Error {
  constructor(
    readonly code: Failure,
    readonly readVersion?: number,
    readonly seconds = 0,
  ) {
    super(code);
  }
}

type WorkoutWrite = {
  queryClient: QueryClient;
  ownerId: string;
  workoutId: string;
  current: () => boolean;
  signOut: () => Promise<void>;
  retryAt: RefObject<number>;
  send: () => Promise<{ response: Response; data?: WorkoutDetails }>;
  matches: (workout: WorkoutDetails) => boolean;
};

/** Run exactly one write. A lost response or conflict requires a newer detail GET. */
export async function verifyWorkoutWrite({
  queryClient,
  ownerId,
  workoutId,
  current,
  signOut,
  retryAt,
  send,
  matches,
}: WorkoutWrite): Promise<WorkoutDetails> {
  const detailKey = accountQueryKeys.workoutDetail(ownerId, workoutId);
  const readKey = accountQueryKeys.workoutDetailRead(ownerId, workoutId);
  const version = () => queryClient.getQueryData<number>(readKey) ?? 0;
  const denied = () => isPrivateReadDenied(queryClient.getQueryState(detailKey)?.error);
  if (denied()) throw new WorkoutWriteFailure('conflict', version());
  const remaining = retryAt.current - Date.now();
  if (remaining > 0)
    throw new WorkoutWriteFailure('throttled', undefined, Math.ceil(remaining / 1000));
  // A GET already in flight cannot prove the outcome of this write.
  const requireRead = async (code: 'conflict' | 'unconfirmed' | 'server'): Promise<never> => {
    if (!current()) throw new WorkoutWriteFailure('session');
    await queryClient.cancelQueries({ queryKey: detailKey });
    if (!current()) throw new WorkoutWriteFailure('session');
    const before = version();
    void queryClient.invalidateQueries({ queryKey: detailKey, refetchType: 'none' });
    void queryClient.invalidateQueries({
      queryKey: accountQueryKeys.workouts(ownerId),
      refetchType: 'none',
    });
    throw new WorkoutWriteFailure(code, before);
  };

  let response;
  try {
    response = await send();
  } catch {
    return requireRead('unconfirmed');
  }
  if (!current()) throw new WorkoutWriteFailure('session');
  const { status, headers } = response.response;
  if (status !== 200) {
    // These endpoints also use 400 when the workout is no longer editable.
    const kind = status === 400 ? 'conflict' : classifyHttpFailure(status);
    switch (kind) {
      case 'unauthenticated':
        await signOut();
        throw new WorkoutWriteFailure('session');
      case 'throttled': {
        const seconds = parseRetryAfterSeconds(headers.get('Retry-After')) ?? 60;
        retryAt.current = Date.now() + seconds * 1000;
        throw new WorkoutWriteFailure('throttled', undefined, seconds);
      }
      case 'forbidden':
      case 'validation':
        throw new WorkoutWriteFailure(kind);
      case 'not-found':
      case 'conflict':
        return requireRead('conflict');
      case 'server':
        return requireRead('server');
      default:
        return requireRead('unconfirmed');
    }
  }

  // A valid write receipt is not a fresh authorization read. Keep the denial
  // and require a newer canonical GET rather than publishing the receipt.
  if (denied()) throw new WorkoutWriteFailure('unconfirmed', version());

  const workout = response.data;
  if (!isWorkoutDetailFor(workout, ownerId, workoutId) || !matches(workout)) {
    return requireRead('unconfirmed');
  }
  return workout;
}

export function useWorkoutWriteFeedback(
  error: Error | null,
  reset: () => void,
  readVersion: number,
  retryAt: RefObject<number>,
) {
  const failure =
    error instanceof WorkoutWriteFailure
      ? error
      : error
        ? new WorkoutWriteFailure('session')
        : null;
  const needsRead = failure?.readVersion !== undefined && readVersion <= failure.readVersion;
  const limited = failure?.code === 'throttled' && failure.seconds > 0;
  useEffect(() => {
    if (!(error instanceof WorkoutWriteFailure) || error.code !== 'throttled') return;
    const timer = setTimeout(reset, Math.max(0, retryAt.current - Date.now()));
    return () => clearTimeout(timer);
  }, [error, reset, retryAt]);

  return {
    limited,
    needsRead,
    failure: failure?.readVersion !== undefined && !needsRead ? null : failure,
  };
}
