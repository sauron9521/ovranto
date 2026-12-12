import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  chartPoints,
  measurementChanges,
  measurementDefaults,
  measurementSchema,
  type Measurement,
  type Trend,
} from '@features/profile/lib/measurements';
import { historyOptions, trendOptions, writeMeasurement } from '@features/profile/api/measurements';

const { account, get, post, patch, remove } = vi.hoisted(() => ({
  account: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@shared/api/account-read', () => ({ readWebAccount: account }));
vi.mock('@shared/api/client', () => ({
  webApi: { GET: get, POST: post, PATCH: patch, DELETE: remove },
}));
const owner = 'current';
const client = new QueryClient();
const current = () => true;
const measuredAt = '2025-01-31T22:12:48.355Z';
const entry: Measurement = {
  id: 'a',
  weightKg: 81.25,
  bodyFatPct: 0,
  waistCm: 80,
  chestCm: null,
  hipsCm: null,
  armCm: null,
  thighCm: null,
  notes: 'Morning',
  measuredAt,
  createdAt: measuredAt,
  updatedAt: measuredAt,
};
const schema = measurementSchema({
  required: 'required',
  date: 'date',
  notes: 'notes',
  invalid: () => 'invalid',
});
const draft = measurementDefaults(entry);
beforeEach(() => {
  account.mockResolvedValue({ response: { status: 200 }, data: { id: owner } });
});
afterEach(() => {
  client.clear();
  vi.resetAllMocks();
});

test('requires one metric and preserves zero and decimal commas', () => {
  const empty = measurementDefaults();
  expect(schema.safeParse({ ...empty, notes: 'only text' }).success).toBe(false);
  const values = schema.parse({ ...empty, bodyFatPct: '0', weightKg: '81,25' });
  expect(measurementChanges(values)).toEqual({
    weightKg: 81.25,
    bodyFatPct: 0,
    measuredAt: expect.any(String),
  });
});
test.each([
  { weightKg: '0' },
  { armCm: '201' },
  { thighCm: '250.01' },
  { chestCm: '12.345' },
  { bodyFatPct: '101' },
  { notes: 'x'.repeat(501) },
  { measuredAt: '2025-02-30T12:00' },
  { measuredAt: '2099-02-02T12:00' },
])('rejects invalid input %#', (patch) => {
  expect(schema.safeParse({ ...draft, ...patch }).success).toBe(false);
});
test('PATCH preserves untouched fields, timestamp precision and explicit clears', () => {
  expect(measurementChanges(draft, entry)).toEqual({});
  expect(
    measurementChanges({ ...draft, notes: ' ', waistCm: '', weightKg: '81,5' }, entry),
  ).toEqual({ notes: null, waistCm: null, weightKg: 81.5 });
});
const trend: Trend = {
  asOf: '2025-02-06T23:00:00Z',
  metric: 'weightKg',
  unit: 'kg',
  range: '7d',
  changes: { '7d': { delta: null } },
  series: [
    { measuredAt, value: 81 },
    { measuredAt: '2025-02-06T10:00:00Z', value: 81 },
  ],
};
test('plots flat and sparse readings at their actual UTC days', () => {
  expect(chartPoints(trend).map(({ x, y }) => [x, y])).toEqual([
    [8, 60],
    [312, 60],
  ]);
  expect(chartPoints({ ...trend, series: [] })).toEqual([]);
});
test('rejects a trend for the wrong metric or duplicate day', async () => {
  const options = trendOptions(owner, 'weightKg', '7d');
  for (const data of [
    { ...trend, metric: 'waistCm' },
    { ...trend, series: [trend.series[0], trend.series[0]] },
  ]) {
    get.mockResolvedValue({ response: { status: 200 }, data });
    await expect(client.fetchQuery(options)).rejects.toThrow();
  }
});
test('different owners never share a key or successfully confirm an obsolete request', async () => {
  expect(historyOptions(owner, 1).queryKey).not.toEqual(historyOptions('another', 1).queryKey);
  get.mockResolvedValue({
    response: { status: 200 },
    data: { data: [entry], meta: { totalPages: 1 } },
  });
  account.mockResolvedValue({ response: { status: 200 }, data: { id: 'another' } });
  await expect(client.fetchQuery(historyOptions(owner, 1))).rejects.toMatchObject({
    changed: true,
  });
  await expect(
    writeMeasurement(owner, { kind: 'create', body: { weightKg: 81 } }, current),
  ).rejects.toMatchObject({ changed: true });
  expect(post).not.toHaveBeenCalled();
});
test('fallback is only used on an explicit missing route and checks account again', async () => {
  post
    .mockResolvedValueOnce({
      response: { status: 404 },
      error: { message: 'Cannot POST /v1/body-measurements' },
    })
    .mockResolvedValueOnce({ response: { status: 201 }, data: entry });
  await writeMeasurement(owner, { kind: 'create', body: { weightKg: 81.25 } }, current);
  expect(post.mock.calls.map(([path]) => path)).toEqual([
    '/v1/body-measurements',
    '/body-measurements',
  ]);
  expect(account).toHaveBeenCalledTimes(2);
});
test('does not submit if the editor unmounts during owner verification', async () => {
  const live = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  await expect(writeMeasurement(owner, { kind: 'delete', id: 'a' }, live)).rejects.toThrow();
  expect(remove).not.toHaveBeenCalled();
});
test('scoped 404 and unknown outcomes never repeat a write', async () => {
  patch.mockResolvedValue({
    response: { status: 404 },
    error: { message: 'Body measurement not found' },
  });
  await expect(
    writeMeasurement(owner, { kind: 'edit', id: 'a', body: { weightKg: 80 } }, current),
  ).rejects.toMatchObject({ status: 404 });
  expect(patch).toHaveBeenCalledOnce();
  post.mockRejectedValue(new Error('network'));
  await expect(
    writeMeasurement(owner, { kind: 'create', body: { weightKg: 81 } }, current),
  ).rejects.toThrow();
  expect(post).toHaveBeenCalledOnce();
});
