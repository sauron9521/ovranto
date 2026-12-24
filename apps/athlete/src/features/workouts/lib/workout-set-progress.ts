import { workoutSetProgress } from '@ovranto/domain';

import type { WorkoutDetailsData } from './workout-details';

type WorkoutExercises = Pick<WorkoutDetailsData, 'exercises'>;

export function getWorkoutSetProgress(workout: WorkoutExercises) {
  const sets = workout.exercises.flatMap((exercise) => exercise.sets);
  const progress = workoutSetProgress(sets);

  return {
    ...progress,
    processed: progress.completed + progress.skipped,
    nextPendingSetId: sets.find((set) => set.status === 'PENDING')?.id ?? null,
  };
}

export function getNextPendingWorkoutSetId(workout: WorkoutExercises, currentSetId: string) {
  const sets = workout.exercises.flatMap((exercise) => exercise.sets);
  const index = sets.findIndex((set) => set.id === currentSetId);
  if (index === -1) return null;
  return sets.slice(index + 1).find((set) => set.status === 'PENDING')?.id ?? null;
}
