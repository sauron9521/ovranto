import type { paths } from '@ovranto/api-client';

export type WorkoutDetails =
  paths['/v1/workouts/{id}']['get']['responses'][200]['content']['application/json'];

/** GETs and write responses feed the same detail cache and set controls. */
export function isWorkoutDetailFor(
  workout: WorkoutDetails | undefined,
  athleteId: string | undefined,
  workoutId: string,
): workout is WorkoutDetails {
  return Boolean(
    athleteId &&
    workout &&
    workout.athleteId === athleteId &&
    workout.id === workoutId &&
    typeof workout.title === 'string' &&
    ['PLANNED', 'IN_PROGRESS', 'CANCELLED', 'COMPLETED'].includes(workout.status) &&
    Array.isArray(workout.exercises) &&
    workout.exercises.every(
      (exercise) =>
        typeof exercise?.id === 'string' &&
        Array.isArray(exercise.sets) &&
        exercise.sets.every(
          (set) =>
            typeof set?.id === 'string' &&
            set.workoutExerciseId === exercise.id &&
            Number.isSafeInteger(set.revision) &&
            set.revision >= 0 &&
            ['PENDING', 'COMPLETED', 'SKIPPED'].includes(set.status),
        ),
    ),
  );
}
