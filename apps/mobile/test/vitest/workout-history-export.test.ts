import { beforeEach, expect, it, vi } from 'vitest';
import { prepareWorkoutHistory } from '@ovranto/api-client/history-export';

const owner = '115c15a1-9a08-4817-bcca-0ec0111353cf';
const result = {
  setNumber: 2,
  actualReps: 7,
  actualWeightKg: '80.50',
  actualDurationSeconds: null,
  actualDistanceMeters: null,
  rpe: '8.5',
  rir: 0,
};
const skipped = { ...result, status: 'SKIPPED', setNumber: 1 };
const secret = 'PRIVATE';
const name = '  +Жим, "лежачи"';
const workout = {
  title: '=Session',
  athleteId: owner,
  status: 'COMPLETED',
  completedAt: '2026-12-10T12:00:00+02:00',
  notes: secret,
  programAssignmentId: secret,
  createdById: secret,
  exercises: [
    { exerciseNameSnapshot: secret, sets: [skipped] },
    {
      exerciseNameSnapshot: name,
      notes: secret,
      sets: [
        skipped,
        {
          ...result,
          status: 'COMPLETED',
          plannedWeightKg: secret,
          notes: secret,
          unrecognized: secret,
        },
      ],
    },
    {
      exerciseNameSnapshot: 'Run',
      sets: [
        {
          ...result,
          setNumber: 1,
          status: 'COMPLETED',
          actualReps: null,
          actualWeightKg: null,
          actualDurationSeconds: 45,
          actualDistanceMeters: '111.75',
        },
      ],
    },
  ],
};
const rows = Array.from({ length: 21 }, (_, i) => ({
  ...workout,
  id: '497b3ec6-8c52-4262-ba0a-' + String(21 - i).padStart(12, '0'),
  ...(i === 20 ? { title: 'Legacy', completedAt: null, exercises: [] } : {}),
}));
const GET = vi.fn();
const progress = vi.fn();
const batch = (skip = 0, total = 21) => ({
  response: { status: 200 },
  data: {
    meta: { total, skip, take: 20, totalPages: Math.ceil(total / 20) },
    data: structuredClone(rows.slice(skip, Math.min(skip + 20, total))),
  },
});
const prepare = (format: 'json' | 'csv' = 'json', signal = new AbortController().signal) =>
  prepareWorkoutHistory({
    owner,
    format,
    api: { GET } as unknown as Parameters<typeof prepareWorkoutHistory>[0]['api'],
    signal,
    progress,
    current: () => true,
  });
beforeEach(() => {
  vi.resetAllMocks();
  GET.mockImplementation(async (_path, options) => batch((options.params.query.page - 1) * 20));
});
it('reads every full page once and matches the versioned single-workout result fields', async () => {
  const file = await prepare();
  expect(GET).toHaveBeenCalledTimes(2);
  expect(GET).toHaveBeenLastCalledWith(
    '/v1/workouts',
    expect.objectContaining({
      params: {
        query: { page: 2, limit: 20, status: 'COMPLETED', sort: 'completedAtDesc', view: 'full' },
      },
    }),
  );
  expect(progress.mock.calls).toEqual([
    [20, 21],
    [21, 21],
  ]);
  expect(file.name).toMatch(/^ovranto-workouts-\d{4}-\d\d-\d\d\.json$/);
  const data = JSON.parse(file.content);
  expect(data.schemaVersion).toBe(1);
  expect(data.exportedAt).toMatch(/Z$/);
  expect(data.workouts).toHaveLength(21);
  expect(data.workouts[0]).toEqual({
    title: '=Session',
    completedAt: '2026-12-10T10:00:00.000Z',
    exercises: [
      { name, sets: [result] },
      {
        name: 'Run',
        sets: [
          {
            ...result,
            setNumber: 1,
            actualReps: null,
            actualWeightKg: null,
            actualDurationSeconds: 45,
            actualDistanceMeters: '111.75',
          },
        ],
      },
    ],
  });
  expect(data.workouts.at(-1)).toEqual({ title: 'Legacy', completedAt: null, exercises: [] });
  expect(file.content).not.toContain(secret);
  expect(file.content).not.toContain(owner);
});
it('preserves ordinals, units, empty values, exact decimals and guarded CSV cells', async () => {
  const file = await prepare('csv');
  const lines = file.content.split('\r\n');
  expect(lines).toHaveLength(43);
  expect(lines[0]).toBe(
    '\uFEFFschemaVersion,exportedAtUtc,workoutNumber,title,completedAtUtc,exerciseNumber,exerciseName,setNumber,actualReps,actualWeightKg,actualDurationSeconds,actualDistanceMeters,rpe,rir',
  );
  expect(lines[1]).toContain(
    `1,"'=Session","2026-12-10T10:00:00.000Z",1,"'  +Жим, ""лежачи""",2,7,"80.50",,,"8.5",0`,
  );
  expect(lines[2]).toContain('2,"Run",1,,,45,"111.75","8.5",0');
  expect(lines[41]?.split(',')).toHaveLength(14);
  expect(lines[41]).toContain('21,"Legacy",,');
  expect(file.content).not.toContain(secret);
  expect(file.content).not.toContain(owner);
});
it.each([
  'duplicate',
  'foreign',
  'planned',
  'newer',
  'gap',
  'count',
  'missing',
  'metrics',
  'setOrder',
] as const)('rejects a %s inconsistency on the final page', async (kind) => {
  const last = batch(20);
  const row = last.data.data[0]!;
  switch (kind) {
    case 'duplicate':
      row.id = rows[0]!.id;
      break;
    case 'foreign':
      row.athleteId = rows[1]!.id;
      break;
    case 'planned':
      row.status = 'PLANNED';
      break;
    case 'newer':
      row.completedAt = '2026-12-11T00:00:00Z';
      break;
    case 'gap':
      last.data.meta.skip = 21;
      break;
    case 'count':
      last.data.meta.total = 22;
      break;
    case 'missing':
      last.data.data = [];
      break;
    case 'metrics':
      row.exercises = [
        {
          exerciseNameSnapshot: 'invalid',
          sets: [{ ...skipped, status: 'COMPLETED', actualWeightKg: '=2' }],
        },
      ];
      break;
    case 'setOrder':
      row.exercises = [{ exerciseNameSnapshot: 'invalid', sets: [skipped, skipped] }];
      break;
  }
  GET.mockResolvedValueOnce(batch()).mockResolvedValueOnce(last);
  await expect(prepare()).rejects.toMatchObject({ code: kind === 'foreign' ? 'owner' : 'invalid' });
});
it('handles an empty journal without emitting a file', async () => {
  GET.mockResolvedValueOnce(batch(0, 0));
  await expect(prepare()).rejects.toMatchObject({ code: 'empty' });
});
it('falls back only for an explicit missing route', async () => {
  GET.mockResolvedValueOnce({
    response: { status: 404 },
    error: { message: 'Cannot GET /v1/workouts?page=1' },
  }).mockResolvedValueOnce(batch(0, 1));
  await prepare();
  expect(GET.mock.calls.map((c) => c[0])).toEqual(['/v1/workouts', '/workouts']);
});
it.each([401, 403, 404, 429, 503])('does not fall back for HTTP %i', async (status) => {
  GET.mockResolvedValueOnce({ response: { status } });
  await expect(prepare()).rejects.toMatchObject({ code: status });
  expect(GET).toHaveBeenCalledOnce();
});
it('cancels between pages without requesting another batch', async () => {
  const controller = new AbortController();
  progress.mockImplementationOnce(() => controller.abort());
  await expect(prepare('csv', controller.signal)).rejects.toThrow();
  expect(GET).toHaveBeenCalledOnce();
});
