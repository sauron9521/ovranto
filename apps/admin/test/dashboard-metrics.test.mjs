import { expect, test, vi } from 'vitest';
import { readAdminDashboardMetrics } from '../src/shared/api/admin-dashboard-metrics';

const origin = 'https://api.example.test';
const cookie = '__Host-admin-sid=fixture';
const metrics = {
  window: { from: '2026-10-01T00:00:00.000Z', toExclusive: '2026-10-31T00:00:00.000Z' },
  registrations: { total: 0, active: 0, suspended: 0 },
  workouts: {
    created: { total: 3, planned: 0, inProgress: 1, completed: 1, cancelled: 1 },
    completedDuringWindow: 4,
  },
  workoutParticipants: { last24Hours: 1, last7Days: 2, last30Days: 3 },
};

test('reads a real zero from the typed route with private server request options', async () => {
  const send = vi.fn().mockResolvedValue(Response.json(metrics));
  await expect(readAdminDashboardMetrics(cookie, origin, send)).resolves.toEqual({
    kind: 'ready',
    data: metrics,
  });
  expect(send).toHaveBeenCalledExactlyOnceWith(origin + '/v1/admin/dashboard/metrics', {
    headers: { cookie, accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
});

test.each([
  [401, 'unauthenticated'],
  [403, 'forbidden'],
  [429, 'unavailable'],
  [503, 'unavailable'],
])('handles upstream %s without returning data or retrying', async (status, kind) => {
  const send = vi.fn().mockResolvedValue(Response.json(metrics, { status }));
  await expect(readAdminDashboardMetrics(cookie, origin, send)).resolves.toEqual({ kind });
  expect(send).toHaveBeenCalledOnce();
});

test.each([
  null,
  { ...metrics, email: 'private' },
  { ...metrics, window: { ...metrics.window, from: 'invalid' } },
  { ...metrics, registrations: { total: 1, active: 1, suspended: -1 } },
  {
    ...metrics,
    workouts: { ...metrics.workouts, created: { ...metrics.workouts.created, total: 9 } },
  },
  { ...metrics, workoutParticipants: { last24Hours: 3, last7Days: 2, last30Days: 4 } },
])('fails closed on a malformed projection', async (value) => {
  await expect(
    readAdminDashboardMetrics(cookie, origin, async () => Response.json(value)),
  ).resolves.toEqual({ kind: 'unavailable' });
});

test('skips unauthenticated or misconfigured reads and handles transport errors', async () => {
  const send = vi.fn().mockRejectedValue(new Error('unreachable'));
  await expect(readAdminDashboardMetrics('', origin, send)).resolves.toEqual({
    kind: 'unauthenticated',
  });
  await expect(readAdminDashboardMetrics(cookie, origin + '/untrusted', send)).resolves.toEqual({
    kind: 'unavailable',
  });
  expect(send).not.toHaveBeenCalled();
  await expect(readAdminDashboardMetrics(cookie, origin, send)).resolves.toEqual({
    kind: 'unavailable',
  });
});
