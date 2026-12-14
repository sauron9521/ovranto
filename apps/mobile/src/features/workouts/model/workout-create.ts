import { useEffect, useRef } from 'react';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import { classifyHttpFailure, parseRetryAfterSeconds } from '@ovranto/api-client';
import { z } from 'zod';

import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { accountQueryKeys } from '@/shared/api/query-client';

import {
  buildMobileMultiWorkoutBody,
  resolveMultiWorkoutCreationAttempt,
  type MobileMultiWorkoutForm,
  mobileMultiWorkoutFormSchema,
  type WorkoutCreationAttempt,
} from '../lib/create-workout-schema';

type Failure =
  | 'offline'
  | 'session'
  | 'forbidden'
  | 'unavailable'
  | 'conflict'
  | 'throttled'
  | 'validation'
  | 'server'
  | 'unconfirmed';

class CreateFailure extends Error {
  constructor(
    readonly code: Failure,
    readonly seconds = 0,
  ) {
    super(code);
  }
}

type Request = {
  form: MobileMultiWorkoutForm;
  ownerId: string;
  current: () => boolean;
  online: boolean;
};

/** Manual creation only. Reviewed offline drafts own their separate durable key. */
export function useCreateMultiMobileWorkout(onDispatch: () => void) {
  const { account, capabilities, getScopedApi, signOut } = useAuth();
  const queryClient = useQueryClient();
  const attempt = useRef<WorkoutCreationAttempt | null>(null);
  const retryAt = useRef(0);
  const ownerId = account?.id ?? '';
  const markerKey = accountQueryKeys.me(ownerId);
  const marker = queryClient.getQueryCache().find({ queryKey: markerKey, exact: true });
  const current = () =>
    Boolean(
      ownerId &&
      marker &&
      queryClient.getQueryData(markerKey) &&
      queryClient.getQueryCache().find({ queryKey: markerKey, exact: true }) === marker,
    );

  const mutation = useMutation({
    // An offline write must fail immediately instead of pausing until reconnect.
    networkMode: 'always',
    retry: false,
    mutationFn: async (request: Request): Promise<string> => {
      if (!request.online || !onlineManager.isOnline()) throw new CreateFailure('offline');
      if (!account || !hasAthleteAccess(capabilities)) throw new CreateFailure('forbidden');
      if (account.id !== request.ownerId || !request.current()) throw new CreateFailure('session');
      const wait = retryAt.current - Date.now();
      if (wait > 0) throw new CreateFailure('throttled', Math.ceil(wait / 1000));
      const api = getScopedApi(() => request.current() && onlineManager.isOnline());
      if (!api) throw new CreateFailure('unavailable');
      const parsed = mobileMultiWorkoutFormSchema.safeParse(request.form);
      if (!parsed.success) throw new CreateFailure('validation');
      const validForm = parsed.data;
      attempt.current = resolveMultiWorkoutCreationAttempt(
        validForm,
        attempt.current,
        () => `mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      );
      onDispatch();
      let response;
      try {
        response = await api.POST('/v1/workouts', {
          headers: { 'Idempotency-Key': attempt.current.key },
          body: buildMobileMultiWorkoutBody(validForm),
        });
      } catch {
        throw new CreateFailure(request.current() ? 'unconfirmed' : 'session');
      }
      if (!request.current()) throw new CreateFailure('session');
      const { status, headers } = response.response;
      if (status !== 201) {
        const kind = classifyHttpFailure(status);
        switch (kind) {
          case 'unauthenticated':
            await signOut();
            throw new CreateFailure('session');
          case 'throttled': {
            const seconds = parseRetryAfterSeconds(headers.get('Retry-After')) ?? 60;
            retryAt.current = Date.now() + seconds * 1000;
            throw new CreateFailure('throttled', seconds);
          }
          case 'conflict':
          case 'forbidden':
          case 'validation':
          case 'server':
            throw new CreateFailure(kind);
          default:
            throw new CreateFailure('unconfirmed');
        }
      }
      if (
        response.data?.athleteId !== request.ownerId ||
        !z.uuid().safeParse(response.data.id).success
      ) {
        throw new CreateFailure('unconfirmed');
      }
      attempt.current = null;
      void queryClient
        .invalidateQueries({ queryKey: accountQueryKeys.workouts(request.ownerId) })
        .catch(() => undefined);
      return response.data.id;
    },
  });

  const { error, reset } = mutation;
  const failure =
    error instanceof CreateFailure ? error : error ? new CreateFailure('unconfirmed') : null;
  const limited = failure?.code === 'throttled' && failure.seconds > 0;
  useEffect(() => {
    if (!(error instanceof CreateFailure) || error.code !== 'throttled') return;
    // Expiry re-enables a button. It never submits the form.
    const timer = setTimeout(reset, Math.max(0, retryAt.current - Date.now()));
    return () => clearTimeout(timer);
  }, [error, reset]);

  return {
    failure,
    limited,
    isPending: mutation.isPending,
    async mutateAsync(form: MobileMultiWorkoutForm) {
      const id = await mutation.mutateAsync({
        form,
        ownerId,
        current,
        online: onlineManager.isOnline(),
      });
      if (!current()) throw new CreateFailure('session');
      return id;
    },
  };
}
