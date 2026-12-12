import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import {
  exerciseProgressOptions,
  previousSetsOptions,
  ProgressError,
} from '@features/exercises/api/exercise-progress-query';

const get = vi.hoisted(() => vi.fn());
vi.mock('@shared/api/client', () => ({ webApi: { GET: get } }));

const client = new QueryClient();
const counts = {
  workoutCount: 1,
  completedSets: 1,
  strengthReps: 5,
  strengthVolumeKg: 0,
  bestWeightKg: 0,
};
const row = { ...counts, date: '2026-11-02' };
const data = { ...counts, exerciseId: 'bench', range: '30d', name: 'Bench', daily: [row] };
const options = () => exerciseProgressOptions('owner', 'bench', '30d');

afterEach(() => {
  client.clear();
  get.mockReset();
});

test('query identities separate accounts, exercises, ranges and recent sets', () => {
  const keys = [
    options(),
    exerciseProgressOptions('second', 'bench', '30d'),
    exerciseProgressOptions('owner', 'curl', '30d'),
    exerciseProgressOptions('owner', 'bench', '90d'),
    previousSetsOptions('owner', 'bench'),
  ];
  expect(new Set(keys.map((option) => JSON.stringify(option.queryKey))).size).toBe(keys.length);
});

test('keeps zeros, sorts without modifying the response and falls back only on missing versioned routes', async () => {
  const missing = 'Cannot GET /v1/workout-analytics/exercises/bench?range=30d';
  const daily = [row, { ...row, date: '2026-11-03', bestWeightKg: null }];
  get
    .mockResolvedValueOnce({ response: { status: 404 }, error: { message: missing } })
    .mockResolvedValueOnce({ response: { status: 200 }, data: { ...data, daily } });
  const result = await client.fetchQuery(options());
  expect(result.daily.map((day) => day.bestWeightKg)).toEqual([null, 0]);
  expect(daily[0].bestWeightKg).toBe(0);
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    '/v1/workout-analytics/exercises/{exerciseId}',
    '/workout-analytics/exercises/{exerciseId}',
  ]);
});
test.each([401, 403, 404, 429, 500])(
  'does not retry or expose the server response for HTTP %i',
  async (status) => {
    get.mockResolvedValue({ response: { status }, error: { message: 'internal' } });
    await expect(client.fetchQuery(options())).rejects.toMatchObject({
      status,
      message: 'Exercise progress unavailable',
    });
    expect(get).toHaveBeenCalledOnce();
  },
);
test.each([
  { exerciseId: 'other' },
  { range: '7d' },
  { daily: [row, row] },
  { daily: [{ ...row, date: '2026-02-30' }] },
  { bestWeightKg: -5 },
])('rejects mismatched or invalid data %j', async (patch) => {
  get.mockResolvedValue({ response: { status: 200 }, data: { ...data, ...patch } });
  await expect(client.fetchQuery(options())).rejects.toBeInstanceOf(ProgressError);
});
test('rejects previous sets that do not identify a completed workout', async () => {
  get.mockResolvedValue({
    response: { status: 200 },
    data: {
      exerciseId: 'bench',
      workoutCompletedAt: null,
      sets: [{ setNumber: 1, setType: 'WORKING', actualReps: 8, actualWeightKg: 55 }],
    },
  });
  await expect(client.fetchQuery(previousSetsOptions('owner', 'bench'))).rejects.toBeInstanceOf(
    ProgressError,
  );
});
