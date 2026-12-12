'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { defaultWorkoutPreferences } from '@ovranto/domain';

import { WorkoutDetails, workoutDetailsQueryOptions } from '@features/workouts/details';
import { workoutPreferencesOptions, WorkoutPreferencesError } from '@features/app-settings';
import { useAuthFailure } from '@shared/api/use-auth-failure';

export function WorkoutSession({ id, accountId }: { id: string; accountId: string }) {
  const onAuthFailure = useAuthFailure();
  // Observe the detail already read by WorkoutDetails without issuing another request.
  const detail = useQuery({
    ...workoutDetailsQueryOptions(id),
    enabled: false,
    select: (workout) => workout.status,
  });
  const query = useQuery({
    ...workoutPreferencesOptions(accountId),
    enabled: detail.data === 'IN_PROGRESS',
  });
  useEffect(() => {
    if (query.error instanceof WorkoutPreferencesError) onAuthFailure(query.error);
  }, [query.error, onAuthFailure]);
  const preferences = query.isSuccess
    ? {
        autoRestTimer: query.data.autoRestTimer ?? defaultWorkoutPreferences.autoRestTimer,
        restDurationSeconds:
          query.data.restDurationSeconds ?? defaultWorkoutPreferences.restDurationSeconds,
      }
    : null;
  return <WorkoutDetails id={id} accountId={accountId} preferences={preferences} />;
}
