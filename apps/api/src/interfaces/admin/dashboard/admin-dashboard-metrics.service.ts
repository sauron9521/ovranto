import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';

import { AdminUsersReadService, type AdminUsersReadActor } from '#core/accounts/public-api';
import { AdminWorkoutMetricsService } from '#core/workouts/public-api';
import type { AdminDashboardMetricsResponse } from './admin-dashboard-metrics.response.js';

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const windowSchema = z.object({ from: z.iso.datetime(), toExclusive: z.iso.datetime() });
const registrationsSchema = z.object({
  window: windowSchema,
  registrations: count,
  activeRegistrations: count,
  suspendedRegistrations: count,
});
const workoutsSchema = z.object({
  window: windowSchema,
  created: z.object({
    total: count,
    planned: count,
    inProgress: count,
    completed: count,
    cancelled: count,
  }),
  completedDuringWindow: count,
  workoutParticipants: z.object({
    last24Hours: count,
    last7Days: count,
    last30Days: count,
  }),
});

/**
 * Internal read adapter only. The future controller must authenticate the
 * live Admin session and enforce the metrics permission. Both feature
 * reads retain their own permission and current-account checks.
 */
@Injectable()
export class AdminDashboardMetricsService {
  constructor(
    private readonly accounts: AdminUsersReadService,
    private readonly workouts: AdminWorkoutMetricsService,
  ) {}

  async read(actor: AdminUsersReadActor): Promise<AdminDashboardMetricsResponse> {
    const asOf = new Date();
    // Sequential transactions: do not contend for the same operator locks
    // in parallel. Same reference time, not a cross-feature MVCC snapshot.
    const registrations = registrationsSchema.safeParse(
      await this.accounts.readRegistrationMetrics(actor, asOf),
    );
    if (!registrations.success)
      throw new ServiceUnavailableException('Dashboard metrics unavailable');
    const workouts = workoutsSchema.safeParse(await this.workouts.read(actor, asOf));
    if (!workouts.success) throw new ServiceUnavailableException('Dashboard metrics unavailable');
    const expected = {
      from: new Date(asOf.getTime() - 30 * 86_400_000).toISOString(),
      toExclusive: asOf.toISOString(),
    };
    const r = registrations.data;
    const w = workouts.data;
    if (
      r.window.from !== expected.from ||
      r.window.toExclusive !== expected.toExclusive ||
      w.window.from !== expected.from ||
      w.window.toExclusive !== expected.toExclusive ||
      r.registrations !== r.activeRegistrations + r.suspendedRegistrations ||
      w.created.total !==
        w.created.planned + w.created.inProgress + w.created.completed + w.created.cancelled ||
      w.workoutParticipants.last24Hours > w.workoutParticipants.last7Days ||
      w.workoutParticipants.last7Days > w.workoutParticipants.last30Days ||
      w.workoutParticipants.last30Days > w.completedDuringWindow
    ) {
      throw new ServiceUnavailableException('Dashboard metrics unavailable');
    }
    // Explicit allowlist: schemas strip unexpected properties; no identity,
    // profile data, credentials or internal database fields are returned.
    return {
      window: expected,
      registrations: {
        total: r.registrations,
        active: r.activeRegistrations,
        suspended: r.suspendedRegistrations,
      },
      workouts: { created: w.created, completedDuringWindow: w.completedDuringWindow },
      workoutParticipants: w.workoutParticipants,
    };
  }
}
