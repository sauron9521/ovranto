/** Keep planned-workout title validation aligned with PATCH /workouts/{id}. */
export function workoutTitleError(value: string): string | null {
  const length = value.trim().length;
  return length < 2 || length > 120 ? 'mobile.planning.invalidTitle' : null;
}
