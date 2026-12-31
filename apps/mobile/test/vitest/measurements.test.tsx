import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { IntlProvider } from 'react-intl';
import { getFlatMessages, type Locale } from '@ovranto/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMobileQueryClient, accountQueryKeys } from '@/shared/api/query-client';
import { journalApi } from '@/features/profile/model/measurement-api';
import {
  chartPoints,
  measurementChanges,
  measurementDefaults,
  measurementSchema,
} from '@/features/profile/lib/measurements';
import MeasurementsRoute from '@/app/profile/measurements';

const auth = vi.hoisted(() => ({
  account: { id: 'athlete' },
  capabilities: { athlete: true, trainer: false, admin: false },
  signOut: vi.fn(),
  getScopedApi: vi.fn(),
}));
vi.mock('@/features/auth', () => ({ useAuth: () => auth }));

const get = vi.fn(),
  post = vi.fn(),
  patch = vi.fn(),
  remove = vi.fn();
const viewer = { owner: auth.account.id, signOut: auth.signOut, getScopedApi: auth.getScopedApi };
const timestamp = '2025-11-12T17:00:52.301Z';
const row = {
  id: '00000000-0000-4000-8000-000000000001',
  measuredAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
  weightKg: 80,
  bodyFatPct: 0,
  notes: 'Morning',
  armCm: null,
  thighCm: null,
  hipsCm: null,
  chestCm: null,
  waistCm: null,
};
const trend = {
  metric: 'weightKg' as const,
  unit: 'kg' as const,
  range: '30d' as const,
  asOf: timestamp,
  latest: { measuredAt: timestamp, value: 80 },
  changes: { '30d': { delta: 0.25 } },
  series: [
    { measuredAt: '2025-10-14T00:00:00Z', value: 80 },
    { measuredAt: timestamp, value: 80 },
  ],
};
const result = (status: number, data?: unknown) => ({ response: { status }, data });
const page = { data: [row], meta: { skip: 0, take: 10, total: 1, totalPages: 1 } };
const key = accountQueryKeys.me(viewer.owner);
function setup() {
  const client = createMobileQueryClient();
  client.setQueryData(key, auth.account);
  const api = journalApi(client, viewer);
  const detach = api.attach();
  return { client, api, detach };
}
async function screen(locale: Locale = 'en') {
  const { client } = setup();
  return render(
    <QueryClientProvider client={client}>
      <IntlProvider locale={locale} defaultLocale="uk" messages={getFlatMessages(locale)}>
        <MeasurementsRoute />
      </IntlProvider>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  auth.capabilities.athlete = true;
  auth.getScopedApi.mockImplementation((current: () => boolean) =>
    current() ? { GET: get, POST: post, PATCH: patch, DELETE: remove } : null,
  );
  get.mockImplementation(async (path: string) =>
    result(200, path.endsWith('/statistics') ? trend : page),
  );
  post.mockResolvedValue(result(201, row));
  patch.mockResolvedValue(result(200, row));
  remove.mockResolvedValue(result(204));
});
afterEach(async () => {
  await cleanup();
  onlineManager.setOnline(true);
});

it('guards a direct route without an athlete grant', async () => {
  auth.capabilities.athlete = false;
  const view = await screen();
  expect(view.toJSON()).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it('loads a localized chart and history, then creates an entry using a decimal comma', async () => {
  const view = await screen('uk');
  expect(await view.findByText('Morning')).toBeTruthy();
  expect(await view.findByText('Вага за 30 днів')).toBeTruthy();
  await fireEvent.press(view.getByTestId('measurement-add'));
  await fireEvent.changeText(view.getByTestId('measurement-weightKg'), '81,25');
  await fireEvent.changeText(view.getByTestId('measurement-bodyFatPct'), '0');
  await fireEvent.press(view.getByTestId('measurement-save'));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith('/v1/body-measurements', {
    body: { weightKg: 81.25, bodyFatPct: 0, measuredAt: expect.any(String) },
  });
  await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(2));
});

it('patches only changed values, preserves the original time and confirms deletion', async () => {
  const view = await screen();
  await fireEvent.press(await view.findByRole('button', { name: /^Edit ·/ }));
  await fireEvent.changeText(view.getByTestId('measurement-notes'), '');
  await fireEvent.press(view.getByTestId('measurement-save'));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledExactlyOnceWith('/v1/body-measurements/{id}', {
      params: { path: { id: row.id } },
      body: { notes: null },
    }),
  );
  await fireEvent.press(await view.findByRole('button', { name: /^Delete ·/ }));
  expect(remove).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('measurement-confirm'));
  await waitFor(() =>
    expect(remove).toHaveBeenCalledExactlyOnceWith('/v1/body-measurements/{id}', {
      params: { path: { id: row.id } },
    }),
  );
});

it('reconciles a lost response with reads only and withholds a second submit', async () => {
  post.mockRejectedValue(new Error('sensitive'));
  const view = await screen();
  await fireEvent.press(await view.findByTestId('measurement-add'));
  await fireEvent.changeText(view.getByTestId('measurement-armCm'), '30');
  await fireEvent.press(view.getByTestId('measurement-save'));
  expect(await view.findByText(/Could not confirm/)).toBeTruthy();
  expect(view.queryByTestId('measurement-save')).toBeNull();
  expect(view.queryByText('sensitive')).toBeNull();
  await fireEvent.press(view.getByText('Review history'));
  expect(await view.findByText('Morning')).toBeTruthy();
  expect(post).toHaveBeenCalledOnce();
});

it('hides all private content when statistics access is denied', async () => {
  get.mockImplementation(async (path: string) =>
    path.endsWith('/statistics') ? result(403) : result(200, page),
  );
  const view = await screen();
  expect(await view.findByText(/do not have access/)).toBeTruthy();
  expect(view.queryByText('Morning')).toBeNull();
  expect(auth.signOut).not.toHaveBeenCalled();
});

it('navigates history independently from chart metric and range', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    ...row,
    id: '00000000-0000-4000-8000-' + String(i + 10).padStart(12, '0'),
  }));
  get.mockImplementation(
    async (
      path: string,
      options: { params: { query: { page?: number; range?: string; metric?: string } } },
    ) => {
      const { page, metric, range } = options.params.query;
      if (path.endsWith('/statistics'))
        return result(200, {
          ...trend,
          metric,
          range,
          unit: metric === 'bodyFatPct' ? '%' : 'kg',
          changes: { [range!]: { delta: -0.5 } },
          series: [],
        });
      return result(200, {
        data: page === 1 ? rows : [{ ...row, notes: 'Older reading' }],
        meta: { skip: page === 1 ? 0 : 10, take: 10, total: 11, totalPages: 2 },
      });
    },
  );
  const view = await screen();
  await fireEvent.press(await view.findByText('Next'));
  expect(await view.findByText('Older reading')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: 'Body fat' }));
  await fireEvent.press(view.getByRole('button', { name: '7 days' }));
  expect(await view.findByText('Body fat over 7 days')).toBeTruthy();
  expect(view.getByText(/-0.5 pp/)).toBeTruthy();
  expect(view.getByText('Older reading')).toBeTruthy();
});

it.each([0, 1, 11])(
  'recovers stale history directly after another session leaves %i readings',
  async (remaining) => {
    let total = 31;
    const reads: number[] = [];
    get.mockImplementation(
      async (path: string, options: { params: { query: { page?: number; limit?: number } } }) => {
        if (path.endsWith('/statistics')) return result(200, trend);
        const page = options.params.query.page!;
        const take = options.params.query.limit!;
        const skip = (page - 1) * take;
        reads.push(page);
        const data = Array.from({ length: Math.max(0, Math.min(take, total - skip)) }, (_, i) => ({
          ...row,
          id: '00000000-0000-4000-8000-' + String(skip + i + 1).padStart(12, '0'),
          notes: 'Reading ' + (skip + i + 1),
        }));
        return result(200, {
          data,
          meta: { skip, take, total, totalPages: Math.ceil(total / take) },
        });
      },
    );
    const view = await screen();
    for (let next = 2; next <= 3; next++) {
      await fireEvent.press(await view.findByRole('button', { name: 'Next' }));
      expect(await view.findByText(next + ' / 4')).toBeTruthy();
    }
    total = remaining;
    await fireEvent.press(view.getByRole('button', { name: 'Next' }));
    expect(
      await view.findByText('No measurements on this page. Return to an earlier page.'),
    ).toBeTruthy();
    expect(view.queryByText('No measurements yet.')).toBeNull();
    expect(view.queryByText('4 / ' + Math.ceil(total / 10))).toBeNull();
    expect(view.getByRole('button', { name: 'Next' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByRole('button', { name: 'Previous' }));
    const last = Math.max(1, Math.ceil(total / 10));
    expect(
      await view.findByText(
        total === 0 ? 'No measurements yet.' : 'Reading ' + ((last - 1) * 10 + 1),
      ),
    ).toBeTruthy();
    expect(reads.at(-1)).toBe(last);
    expect(post).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  },
);

it('never submits invalid values and keeps valid input after rejection', async () => {
  post.mockResolvedValue(result(400));
  const view = await screen();
  await fireEvent.press(await view.findByTestId('measurement-add'));
  await fireEvent.changeText(view.getByTestId('measurement-weightKg'), '601');
  await fireEvent.press(view.getByTestId('measurement-save'));
  expect(await view.findByText(/Enter 1 to 600/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  await fireEvent.changeText(view.getByTestId('measurement-weightKg'), '81');
  await fireEvent.press(view.getByTestId('measurement-save'));
  expect(await view.findByText('Check the measurement values and date.')).toBeTruthy();
  expect(view.getByTestId('measurement-weightKg').props.value).toBe('81');
  expect(post).toHaveBeenCalledOnce();
});

it('only falls back for an explicit missing write route', async () => {
  const { api } = setup();
  post.mockResolvedValueOnce({
    ...result(404),
    error: { message: 'Cannot POST /v1/body-measurements' },
  });
  const body = { weightKg: 70 };
  await api.write({ kind: 'create', body });
  expect(post.mock.calls).toEqual([
    ['/v1/body-measurements', { body }],
    ['/body-measurements', { body }],
  ]);
  remove.mockResolvedValue(result(404));
  await expect(api.write({ kind: 'delete', id: row.id })).rejects.toMatchObject({ code: 404 });
  expect(remove).toHaveBeenCalledOnce();
});

it('blocks an offline write without queueing it on reconnect', async () => {
  const { api } = setup();
  onlineManager.setOnline(false);
  await expect(api.write({ kind: 'delete', id: row.id })).rejects.toMatchObject({
    code: 'offline',
  });
  onlineManager.setOnline(true);
  expect(remove).not.toHaveBeenCalled();
});

it.each(['sign-in', 'unmount'])('does not fall back across a %s boundary', async (mode) => {
  const { api, client, detach } = setup();
  post.mockImplementationOnce(async () => {
    if (mode === 'sign-in') {
      client.clear();
      client.setQueryData(key, auth.account);
    } else detach();
    return { ...result(404), error: { message: 'Cannot POST /v1/body-measurements' } };
  });
  await expect(api.write({ kind: 'create', body: { weightKg: 70 } })).rejects.toMatchObject({
    code: 'changed',
  });
  expect(post).toHaveBeenCalledOnce();
});

it('does not sign out a new session on a late 401', async () => {
  const { api, client } = setup();
  get.mockImplementationOnce(async () => {
    client.clear();
    client.setQueryData(key, auth.account);
    return result(401);
  });
  await expect(api.history(1, new AbortController().signal)).rejects.toMatchObject({
    code: 'changed',
  });
  expect(auth.signOut).not.toHaveBeenCalled();
});

it.each([401, 403, 429, 500])(
  'handles HTTP %i without replay and signs out only on 401',
  async (status) => {
    const { api } = setup();
    patch.mockResolvedValue(result(status));
    await expect(
      api.write({ kind: 'edit', id: row.id, body: { bodyFatPct: 0 } }),
    ).rejects.toMatchObject({ code: status });
    expect(patch).toHaveBeenCalledOnce();
    expect(auth.signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  },
);

it('rejects a duplicate day, invalid unit or malformed page', async () => {
  const { api } = setup();
  const signal = new AbortController().signal;
  get.mockResolvedValueOnce(result(200, { ...trend, series: [trend.latest, trend.latest] }));
  await expect(api.trend('weightKg', '30d', signal)).rejects.toMatchObject({ code: 'invalid' });
  get.mockResolvedValueOnce(result(200, { ...trend, unit: 'cm' }));
  await expect(api.trend('weightKg', '30d', signal)).rejects.toMatchObject({ code: 'invalid' });
  get.mockResolvedValueOnce(result(200, { ...page, meta: { ...page.meta, total: 7 } }));
  await expect(api.history(1, signal)).rejects.toMatchObject({ code: 'invalid' });
});

it('uses the actual UTC days for a sparse flat series', () => {
  expect(chartPoints(trend).map((p) => [p.x, p.y])).toEqual([
    [8, 60],
    [312, 60],
  ]);
  expect(chartPoints({ ...trend, series: [] })).toEqual([]);
});

const schema = measurementSchema({
  invalid: () => 'invalid',
  notes: 'notes',
  date: 'date',
  required: 'required',
});
it.each([
  { weightKg: '0' },
  { bodyFatPct: '101' },
  { notes: 'x'.repeat(501) },
  { measuredAt: '2025-02-30 10:00' },
  { measuredAt: '2099-01-01 10:00' },
  { weightKg: '0.456' },
])('rejects invalid journal data %#', (patch) => {
  expect(schema.safeParse({ ...measurementDefaults(row), ...patch }).success).toBe(false);
});
it('keeps timestamp precision on edits and distinguishes zero from clearing a field', () => {
  const values = measurementDefaults(row);
  expect(measurementChanges(values, row)).toEqual({});
  expect(measurementChanges({ ...values, weightKg: '', armCm: '33,5' }, row)).toEqual({
    weightKg: null,
    armCm: 33.5,
  });
  expect(schema.safeParse({ ...measurementDefaults(), notes: 'notes only' }).success).toBe(false);
});
