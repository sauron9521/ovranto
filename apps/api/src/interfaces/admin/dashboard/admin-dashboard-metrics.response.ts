import { z } from 'zod';

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** Candidate HTTP response contract; not registered in OpenAPI or the live API. */
export const adminDashboardMetricsResponseSchema = z.strictObject({
  window: z.strictObject({ from: z.iso.datetime(), toExclusive: z.iso.datetime() }),
  registrations: z.strictObject({ total: count, active: count, suspended: count }),
  workouts: z.strictObject({
    created: z.strictObject({
      total: count,
      planned: count,
      inProgress: count,
      completed: count,
      cancelled: count,
    }),
    completedDuringWindow: count,
  }),
  workoutParticipants: z.strictObject({
    last24Hours: count,
    last7Days: count,
    last30Days: count,
  }),
});
export type AdminDashboardMetricsResponse = z.infer<typeof adminDashboardMetricsResponseSchema>;
