import { exportMeasurements } from '@features/profile/api/measurement-export';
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
import {
  historyOptions,
  measurementSummaryOptions,
  trendOptions,
  writeMeasurement,
} from '@features/profile/api/measurements';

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

const journal = Array.from({ length: 101 }, (_, i) => ({
  ...entry,
  id: '00000000-0000-4000-8000-' + String(101 - i).padStart(12, '0'),
}));
function batch(data: Measurement[], skip = 0, total = 101) {
  return {
    response: { status: 200 },
    data: { data, meta: { total, skip, take: 100, totalPages: Math.ceil(total / 100) } },
  };
}
const download = (signal = new AbortController().signal) =>
  exportMeasurements(owner, 'json', signal, vi.fn());
test('serializes only public fields, in UTC with original notes, and validates every page owner', async () => {
  const progress = vi.fn();
  const note = '\t=так, "текст"\nрядок';
  const first = {
    ...journal[0],
    notes: note,
    measuredAt: '2025-02-01T00:12:48.355+02:00',
    userId: 'private',
  };
  get
    .mockResolvedValueOnce(batch([first, ...journal.slice(1, 100)]))
    .mockResolvedValueOnce(batch(journal.slice(100), 100));
  const file = await exportMeasurements(owner, 'json', new AbortController().signal, progress);
  expect(JSON.parse(await file.text())).toEqual([
    { ...journal[0], notes: note },
    ...journal.slice(1),
  ]);
  expect(progress.mock.calls).toEqual([
    [100, 101],
    [101, 101],
  ]);
  expect(account).toHaveBeenCalledTimes(2);
});
test.each(['=1', ' +1', '\t-1', '\n@name', '\uFEFF＝1'])('protects CSV text %#', async (notes) => {
  get.mockResolvedValueOnce(batch([{ ...journal[0], notes }], 0, 1));
  const file = await exportMeasurements(owner, 'csv', new AbortController().signal, vi.fn());
  expect(await file.text()).toContain('"\'' + notes + '"');
});
test.each([
  batch(journal.slice(100), 99),
  batch([], 100),
  batch(journal.slice(100), 100, 102),
  batch(journal.slice(0, 1), 100),
  batch([{ ...journal[100], measuredAt: '2026-01-01T00:00:00Z' }], 100),
  batch([{ ...journal[100], weightKg: NaN }], 100),
  batch([{ ...journal[100], id: 'invalid' }], 100),
  { response: { status: 429 } },
  { response: { status: 500 } },
])('discards an incomplete, changed or invalid export on page two %#', async (last) => {
  get.mockResolvedValueOnce(batch(journal.slice(0, 100))).mockResolvedValueOnce(last);
  await expect(download()).rejects.toThrow('Measurement request failed');
  expect(get).toHaveBeenCalledTimes(2);
});
test('discards the full export if the owner changes on the last page', async () => {
  get
    .mockResolvedValueOnce(batch(journal.slice(0, 100)))
    .mockResolvedValueOnce(batch(journal.slice(100), 100));
  account
    .mockResolvedValueOnce({ response: { status: 200 }, data: { id: owner } })
    .mockResolvedValueOnce({ response: { status: 200 }, data: { id: 'other' } });
  await expect(download()).rejects.toMatchObject({ changed: true });
});
test('does not start another page after cancellation', async () => {
  get.mockResolvedValueOnce(batch(journal.slice(0, 100)));
  const controller = new AbortController();
  await expect(
    exportMeasurements(owner, 'csv', controller.signal, () => controller.abort()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(get).toHaveBeenCalledOnce();
});

const summaryTrend = {
  ...trend,
  latest: trend.series.at(-1),
  range: '30d',
  changes: { '30d': { delta: null } },
};
function mockSummary(data: unknown[], total = data.length) {
  get.mockImplementation(async (path: string) => ({
    response: { status: 200 },
    data: path.endsWith('/statistics')
      ? summaryTrend
      : { data, meta: { skip: 0, take: 3, total, totalPages: Math.ceil(total / 3) } },
  }));
}
test('dashboard requests a bounded first page and one 30-day weight series, keeping private notes out of cache', async () => {
  mockSummary(journal.slice(0, 3), 101);
  const options = measurementSummaryOptions(owner);
  const result = await client.fetchQuery(options);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledWith(
    '/v1/body-measurements',
    expect.objectContaining({ params: { query: { page: 1, limit: 3 } } }),
  );
  expect(get).toHaveBeenCalledWith(
    '/v1/body-measurements/statistics',
    expect.objectContaining({ params: { query: { metric: 'weightKg', range: '30d' } } }),
  );
  expect(result.recent).toHaveLength(3);
  expect(result.recent[0]).toMatchObject({ weightKg: 81.25, bodyFatPct: 0 });
  expect(result.recent[0]).not.toHaveProperty('notes');
  expect(result.recent[0]).not.toHaveProperty('updatedAt');
  expect(result.trend.latest).toEqual(summaryTrend.latest);
  expect(account).toHaveBeenCalledOnce();
  expect(client.getQueryData(measurementSummaryOptions('other').queryKey)).toBeUndefined();
});

test('dashboard rejects a different owner before caching any readings', async () => {
  mockSummary([journal[0]]);
  account.mockResolvedValue({ response: { status: 200 }, data: { id: 'switched' } });
  const options = measurementSummaryOptions(owner);
  await expect(client.fetchQuery(options)).rejects.toMatchObject({ changed: true });
  expect(client.getQueryData(options.queryKey)).toBeUndefined();
});

test.each([401, 403, 429])(
  'dashboard propagates account recheck failure %i without a partial result',
  async (status) => {
    mockSummary([journal[0]]);
    account.mockResolvedValue({ response: { status } });
    const options = measurementSummaryOptions(owner);
    await expect(client.fetchQuery(options)).rejects.toMatchObject({ status });
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
  },
);

test.each([
  { rows: journal.slice(0, 4), total: 4 },
  { rows: [journal[0]], total: 2 },
  { rows: [journal[0], journal[0]], total: 2 },
  { rows: [journal[0], { ...journal[1], measuredAt: '2025-02-01T00:00:00Z' }], total: 2 },
  { rows: [{ ...journal[0], measuredAt: 'yesterday' }], total: 1 },
  { rows: [{ ...journal[0], weightKg: 700 }], total: 1 },
])('dashboard rejects malformed or incomplete recent entries %#', async ({ rows, total }) => {
  mockSummary(rows, total);
  await expect(client.fetchQuery(measurementSummaryOptions(owner))).rejects.toThrow(
    'Measurement request failed',
  );
});
