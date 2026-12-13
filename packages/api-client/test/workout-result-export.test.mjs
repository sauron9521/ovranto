import { expect, it, vi } from 'vitest';
import { readWorkoutResult, workoutResultFile } from '@ovranto/api-client/history-export';

const id = '123e4567-e89b-42d3-a456-426614174000';
const recorded = {
  setNumber: 2,
  actualReps: 8,
  actualWeightKg: '25.50',
  actualDurationSeconds: null,
  actualDistanceMeters: null,
  rpe: '7.5',
  rir: 2,
};
const summary = {
  schemaVersion: 1,
  text: 'Ранок\nЖим 8 × 25.50 кг',
  workout: {
    title: 'Ранок',
    completedAt: '2026-11-05T12:00:00Z',
    exercises: [{ name: 'Жим', sets: [recorded] }],
  },
};
const ok = (data = summary) => ({ response: { status: 200 }, data });
const missing = {
  response: { status: 404 },
  error: { message: 'Cannot GET /v1/workouts/' + id + '/export?locale=uk' },
};
function request(GET, overrides = {}) {
  return {
    api: { GET },
    id,
    locale: 'uk',
    signal: new AbortController().signal,
    current: () => true,
    ...overrides,
  };
}

it('requests fresh localized results and writes only version 1 fields', async () => {
  const data = structuredClone(summary);
  data.workout.athleteId = id;
  data.workout.exercises[0].notes = 'private';
  data.workout.exercises[0].sets[0].plannedReps = 10;
  const GET = vi.fn().mockResolvedValue(ok(data));
  const verifyOwner = vi.fn();
  const options = request(GET, { verifyOwner });
  const result = await readWorkoutResult(options);
  expect(GET).toHaveBeenCalledWith('/v1/workouts/{id}/export', {
    signal: options.signal,
    cache: 'no-store',
    params: { path: { id }, query: { locale: 'uk' } },
  });
  expect(verifyOwner).toHaveBeenCalledWith(options.signal);
  expect(workoutResultFile(result, 'json')).toEqual({
    name: 'ovranto-workouts-result-2026-11-05.json',
    mimeType: 'application/json',
    content: JSON.stringify(summary, null, 2),
  });
  expect(workoutResultFile(result, 'txt')).toEqual({
    name: 'ovranto-workouts-result-2026-11-05.txt',
    mimeType: 'text/plain',
    content: summary.text,
  });
});

it('keeps an undated result without recorded sets and uses a legacy route only when the endpoint is missing', async () => {
  const workout = { title: 'Legacy', completedAt: null, exercises: [] };
  const GET = vi
    .fn()
    .mockResolvedValueOnce(missing)
    .mockResolvedValueOnce(ok({ ...summary, workout }));
  const result = await readWorkoutResult(request(GET));
  expect(GET.mock.calls.map(([path]) => path)).toEqual([
    '/v1/workouts/{id}/export',
    '/workouts/{id}/export',
  ]);
  expect(result.workout).toEqual(workout);
  expect(workoutResultFile(result, 'json').name).toBe('ovranto-workouts-result.json');
});

it.each([401, 403, 404, 429])('propagates HTTP %i without a second request', async (status) => {
  const GET = vi
    .fn()
    .mockResolvedValue({ response: { status }, error: { message: 'Workout unavailable' } });
  await expect(readWorkoutResult(request(GET))).rejects.toMatchObject({ code: status });
  expect(GET).toHaveBeenCalledOnce();
});

it('stops before fallback once the scope changes', async () => {
  let active = true;
  const GET = vi.fn(async () => {
    active = false;
    return missing;
  });
  await expect(readWorkoutResult(request(GET, { current: () => active }))).rejects.toMatchObject({
    code: 'changed',
  });
  expect(GET).toHaveBeenCalledOnce();
});
it('discards the result when cancelled during the final account check', async () => {
  const controller = new AbortController();
  await expect(
    readWorkoutResult(
      request(async () => ok(), {
        signal: controller.signal,
        verifyOwner: async () => controller.abort(),
      }),
    ),
  ).rejects.toMatchObject({ code: 'changed' });
});

it.each([
  { schemaVersion: 2 },
  { text: '' },
  ...[
    [],
    [{ ...recorded, actualWeightKg: 25.5 }],
    [recorded, recorded],
    [recorded, { ...recorded, setNumber: 1 }],
  ].map((sets) => ({ workout: { ...summary.workout, exercises: [{ name: 'Жим', sets }] } })),
])('rejects invalid export data %#', async (patch) => {
  await expect(
    readWorkoutResult(request(async () => ok({ ...summary, ...patch }))),
  ).rejects.toMatchObject({ code: 'invalid' });
});
