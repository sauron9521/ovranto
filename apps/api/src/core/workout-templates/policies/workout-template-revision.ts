import { createHash } from 'node:crypto';
import type { WorkoutTemplatePayload } from '../selects/workout-template.select.js';

export function workoutTemplateRevision(template: WorkoutTemplatePayload): string {
  const canonical = JSON.stringify(template, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}
export function templateSnapshot(template: WorkoutTemplatePayload) {
  return { revision: workoutTemplateRevision(template), template };
}
