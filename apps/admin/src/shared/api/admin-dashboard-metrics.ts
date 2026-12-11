import { readCompatibleFetchRoute, type operations } from '@ovranto/api-client';

import { getAdminApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';

type Metrics =
  operations['AdminDashboardMetricsController_read_v1']['responses'][200]['content']['application/json'];
type Result =
  { kind: 'ready'; data: Metrics } | { kind: 'unauthenticated' | 'forbidden' | 'unavailable' };

function hasFields<K extends string>(
  value: unknown,
  keys: readonly K[],
): value is Record<K, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function hasCounts<K extends string>(
  value: unknown,
  keys: readonly K[],
): value is Record<K, number> {
  return (
    hasFields(value, keys) &&
    keys.every((key) => {
      const count = value[key];
      return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
    })
  );
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString() === value;
}

function isMetrics(value: unknown): value is Metrics {
  if (!hasFields(value, ['window', 'registrations', 'workouts', 'workoutParticipants']))
    return false;
  const { window, registrations, workouts, workoutParticipants } = value;
  if (
    !hasFields(window, ['from', 'toExclusive']) ||
    !isTimestamp(window.from) ||
    !isTimestamp(window.toExclusive) ||
    !hasCounts(registrations, ['total', 'active', 'suspended']) ||
    !hasFields(workouts, ['created', 'completedDuringWindow']) ||
    !hasCounts(workouts.created, ['total', 'planned', 'inProgress', 'completed', 'cancelled']) ||
    !hasCounts(workoutParticipants, ['last24Hours', 'last7Days', 'last30Days'])
  )
    return false;
  const { created, completedDuringWindow } = workouts;
  return (
    typeof completedDuringWindow === 'number' &&
    Number.isSafeInteger(completedDuringWindow) &&
    Date.parse(window.toExclusive) - Date.parse(window.from) === 30 * 86400000 &&
    registrations.total === registrations.active + registrations.suspended &&
    created.total ===
      created.planned + created.inProgress + created.completed + created.cancelled &&
    workoutParticipants.last24Hours <= workoutParticipants.last7Days &&
    workoutParticipants.last7Days <= workoutParticipants.last30Days &&
    workoutParticipants.last30Days <= completedDuringWindow
  );
}

export async function readAdminDashboardMetrics(
  cookie: string,
  configured?: string,
  send: typeof fetch = fetch,
): Promise<Result> {
  if (!cookie) return { kind: 'unauthenticated' };
  try {
    const resolved = configured ?? readConfiguredApiOrigin();
    if (!resolved) return { kind: 'unavailable' };
    const origin = getAdminApiOrigin(resolved);
    const path = '/v1/admin/dashboard/metrics';
    const signal = AbortSignal.timeout(5000);
    const response = await readCompatibleFetchRoute(path, signal, (versioned) =>
      send(origin + (versioned ? path : '/admin/dashboard/metrics'), {
        headers: { cookie, accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal,
      }),
    );
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status !== 200) return { kind: 'unavailable' };
    const body: unknown = await response.json();
    return isMetrics(body) ? { kind: 'ready', data: body } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
