import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { readCompatibleApiRoute, type operations } from '@ovranto/api-client';

import { webApi } from '@shared/api/client';

type Summary =
  operations['WorkoutAnalyticsController_exercise_v1']['responses'][200]['content']['application/json'];
export type ProgressRange = Summary['range'];
type Previous =
  operations['WorkoutAnalyticsController_previousSets_v1']['responses'][200]['content']['application/json'];

const counts = {
  workoutCount: z.int().nonnegative(),
  completedSets: z.int().nonnegative(),
  strengthReps: z.int().nonnegative(),
  strengthVolumeKg: z.number().nonnegative(),
  bestWeightKg: z.number().nonnegative().nullable(),
};
const summary = z.object({
  ...counts,
  exerciseId: z.string(),
  range: z.enum(['7d', '30d', '90d']),
  name: z.string().nullable(),
  daily: z.array(z.object({ ...counts, date: z.iso.date() })).max(90),
});
const previous = z.object({
  exerciseId: z.string(),
  workoutCompletedAt: z.iso.datetime({ offset: true }).nullable(),
  sets: z
    .array(
      z.object({
        setNumber: z.int().positive(),
        setType: z.enum(['WARMUP', 'WORKING', 'DROP_SET', 'AMRAP']),
        actualReps: z.int().positive().nullable(),
        actualWeightKg: z.number().nonnegative().nullable(),
      }),
    )
    .max(100),
}) satisfies z.ZodType<Previous>;

export class ProgressError extends Error {
  constructor(readonly status?: number) {
    super('Exercise progress unavailable');
  }
}

export function exerciseProgressOptions(
  accountId: string,
  exerciseId: string,
  range: ProgressRange,
) {
  return queryOptions({
    queryKey: ['workout-analytics', 'exercise', accountId, exerciseId, range] as const,
    async queryFn({ signal }) {
      const options = { params: { path: { exerciseId }, query: { range } }, signal };
      const result = await readCompatibleApiRoute(
        '/v1/workout-analytics/exercises/' + encodeURIComponent(exerciseId),
        signal,
        (v1) =>
          webApi.GET(
            v1
              ? '/v1/workout-analytics/exercises/{exerciseId}'
              : '/workout-analytics/exercises/{exerciseId}',
            options,
          ),
      );
      if (result.response.status !== 200) throw new ProgressError(result.response.status);
      const { data } = summary.safeParse(result.data);
      if (
        !data ||
        data.exerciseId !== exerciseId ||
        data.range !== range ||
        new Set(data.daily.map((day) => day.date)).size !== data.daily.length
      )
        throw new ProgressError();
      data.daily.sort((a, b) => b.date.localeCompare(a.date));
      return data;
    },
    retry: false,
    gcTime: 0,
  });
}

export function previousSetsOptions(accountId: string, exerciseId: string) {
  return queryOptions({
    queryKey: ['workout-analytics', 'exercise', accountId, exerciseId, 'previous-sets'] as const,
    async queryFn({ signal }) {
      const options = { params: { path: { exerciseId } }, signal };
      const result = await readCompatibleApiRoute(
        '/v1/workout-analytics/exercises/' + encodeURIComponent(exerciseId) + '/previous-sets',
        signal,
        (v1) =>
          webApi.GET(
            v1
              ? '/v1/workout-analytics/exercises/{exerciseId}/previous-sets'
              : '/workout-analytics/exercises/{exerciseId}/previous-sets',
            options,
          ),
      );
      if (result.response.status !== 200) throw new ProgressError(result.response.status);
      const { data } = previous.safeParse(result.data);
      if (!data || data.exerciseId !== exerciseId || (data.sets.length && !data.workoutCompletedAt))
        throw new ProgressError();
      return data;
    },
    retry: false,
    gcTime: 0,
  });
}
