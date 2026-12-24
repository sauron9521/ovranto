import { canCompleteWorkout as canCompleteSets, canTransitionWorkout } from '@ovranto/domain';

import type { WorkoutDetailsData } from './workout-details';

export type WorkoutAction = 'start' | 'complete' | 'cancel';

export function canCompleteWorkout(workout: WorkoutDetailsData): boolean {
  return (
    canTransitionWorkout(workout.status, 'COMPLETED') &&
    canCompleteSets(workout.exercises.flatMap((exercise) => exercise.sets))
  );
}

export function availableWorkoutActions(workout: WorkoutDetailsData): WorkoutAction[] {
  const actions: WorkoutAction[] = [];
  if (canTransitionWorkout(workout.status, 'IN_PROGRESS')) actions.push('start');
  if (canCompleteWorkout(workout)) actions.push('complete');
  if (canTransitionWorkout(workout.status, 'CANCELLED')) actions.push('cancel');
  return actions;
}

export function getWorkoutActionErrorMessage(status?: number): string {
  if (status === 400 || status === 409) {
    return 'Стан тренування змінився або дія недоступна. Оновіть дані та спробуйте ще раз.';
  }
  if (status === 403 || status === 404) {
    return 'Тренування не знайдено або немає доступу.';
  }
  if (status === 429) return 'Забагато запитів. Спробуйте пізніше.';
  return 'Не вдалося виконати дію. Перевірте стан тренування та спробуйте ще раз.';
}

export const WORKOUT_ACTION_LABELS: Record<WorkoutAction, string> = {
  start: 'Розпочати тренування',
  complete: 'Завершити тренування',
  cancel: 'Скасувати тренування',
};
