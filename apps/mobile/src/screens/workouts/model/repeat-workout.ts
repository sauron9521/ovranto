import type { QueryClient } from '@tanstack/react-query';
import { accountQueryKeys } from '@/shared/api/query-client';
import type { WorkoutDetails } from '@/features/workouts/details';
import { maxPlannedSets, type MobileMultiWorkoutForm } from '@/features/workouts/create-schema';

// Copy only what was prescribed. Missing targets stay blank for explicit editing.
export function repeatWorkoutPlan(client: QueryClient, ownerId: string, sourceId: string) {
  const state = client.getQueryState<WorkoutDetails>(
    accountQueryKeys.workoutDetail(ownerId, sourceId),
  );
  const workout = state?.data;
  if (
    !ownerId ||
    !sourceId ||
    state?.status !== 'success' ||
    !workout ||
    workout.id !== sourceId ||
    workout.athleteId !== ownerId ||
    workout.status !== 'COMPLETED' ||
    !workout.exercises.length ||
    workout.exercises.length > 50 ||
    workout.exercises.some(({ sets }) => !sets.length || sets.length > maxPlannedSets)
  )
    return null;

  const exerciseNames = new Map<string, string>();
  const form: MobileMultiWorkoutForm = {
    title: workout.title,
    exercises: workout.exercises.map((exercise) => {
      exerciseNames.set(exercise.exerciseId, exercise.exerciseNameSnapshot);
      return {
        exerciseId: exercise.exerciseId,
        sets: exercise.sets.map((set) => ({
          ...(set.setType !== 'WORKING' && { setType: set.setType }),
          reps: String(set.plannedReps ?? ''),
          weightKg: set.plannedWeightKg ?? '',
          durationSeconds: String(set.plannedDurationSeconds ?? ''),
          distanceMeters: set.plannedDistanceMeters ?? '',
          restSeconds: String(set.restSeconds ?? ''),
          targetRpe: set.targetRpe ?? '',
          targetRir: String(set.targetRir ?? ''),
        })),
      };
    }),
  };
  return { form, exerciseNames };
}
