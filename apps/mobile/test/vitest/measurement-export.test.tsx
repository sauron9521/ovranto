import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import { getFlatMessages } from '@ovranto/i18n';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMobileQueryClient, accountQueryKeys } from '@/shared/api/query-client';
import { journalApi } from '@/features/profile/model/measurement-api';
import { prepareMeasurements } from '@/features/profile/model/measurement-export';
import { MeasurementExport } from '@/features/profile/ui/measurement-export';
import { MeasurementSummary } from '@/features/profile/ui/measurement-summary';
import { summaryKey } from '@/features/profile/model/use-journal-api';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/model/save-measurements', () => ({ saveMeasurements: save }));
const GET = vi.fn();
const session = { owner: 'athlete', getScopedApi: vi.fn(), signOut: vi.fn() };
const key = accountQueryKeys.me(session.owner);
const time = '2026-11-15T08:00:00.000Z';
const notes = '=тест, "нотатки"\nдругий рядок';
const entries = Array.from({ length: 101 }, (_, i) => ({
  id: '00000000-0000-4000-8000-' + String(101 - i).padStart(12, '0'),
  measuredAt: new Date(Date.parse(time) - i * 86400000).toISOString(),
  createdAt: time,
  updatedAt: time,
  weightKg: i === 0 ? null : 80.25,
  armCm: null,
  bodyFatPct: 0,
  waistCm: 82.5,
  chestCm: null,
  thighCm: null,
  hipsCm: null,
  notes: i === 100 ? notes : 'Private note',
}));
const trend = {
  metric: 'weightKg',
  range: '30d',
  unit: 'kg',
  asOf: time,
  latest: { measuredAt: entries[1]!.measuredAt, value: 80.25 },
  changes: { '30d': { delta: -0.5 } },
  series: [],
};
function batch(skip = 0, take = 100, total = 101) {
  return {
    response: { status: 200 },
    data: {
      data: entries.slice(skip, skip + take).map((row) => ({ ...row, internal: 'not public' })),
      meta: { total, take, skip, totalPages: Math.ceil(total / take) },
    },
  };
}
function setup() {
  const client = createMobileQueryClient();
  client.setQueryData(key, { id: session.owner });
  const api = journalApi(client, session);
  api.attach();
  return { api, client };
}
beforeEach(() => {
  vi.resetAllMocks();
  session.getScopedApi.mockReturnValue({ GET });
  GET.mockImplementation(
    async (
      path: string,
      { params: { query } }: { params: { query: { page: number; limit: number } } },
    ) =>
      path.endsWith('statistics')
        ? { response: { status: 200 }, data: trend }
        : batch((query.page - 1) * query.limit, query.limit),
  );
});
afterEach(async () => {
  await cleanup();
});

it('limits Home reads to three, preserves zero, and never caches private notes', async () => {
  const { client } = setup();
  const open = vi.fn();
  const view = await render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="en" messages={getFlatMessages('en')}>
        <MeasurementSummary {...session} open={open} />
      </IntlProvider>
    </QueryClientProvider>,
  );
  expect(await view.findByText('Weight over 30 days')).toBeTruthy();
  expect(view.getByText(/-0.5 kg/)).toBeTruthy();
  expect(view.getAllByText(/Body fat 0 %/)).toHaveLength(3);
  expect(view.queryByText('Private note')).toBeNull();
  const data = client.getQueryData(summaryKey(session.owner));
  expect(data).toBeDefined();
  expect(JSON.stringify(data)).not.toContain('notes');
  expect(GET).toHaveBeenCalledWith(
    '/v1/body-measurements',
    expect.objectContaining({ params: { query: { page: 1, limit: 3 } } }),
  );
  await fireEvent.press(view.getByTestId('home-measurement-journal'));
  expect(open).toHaveBeenCalledOnce();
});
it('checks grants after both summary requests', async () => {
  const { api, client } = setup();
  GET.mockImplementationOnce(async () => {
    client.clear();
    return batch(0, 3);
  });
  await expect(api.summary(new AbortController().signal)).rejects.toMatchObject({
    code: 'changed',
  });
});
it('exports the complete JSON with normalized UTC dates and only public fields', async () => {
  const { api } = setup();
  const update = vi.fn();
  const first = batch();
  first.data.data[0]!.measuredAt = '2026-11-15T10:00:00+02:00';
  GET.mockResolvedValueOnce(first);
  const file = await prepareMeasurements(api, 'json', new AbortController().signal, update);
  expect(JSON.parse(file.content)).toEqual(entries);
  expect(file.mimeType).toBe('application/json');
  expect(file.name).toMatch(/^ovranto-measurements-\d{4}-\d\d-\d\d\.json$/);
  expect(update.mock.calls).toEqual([
    [100, 101],
    [101, 101],
  ]);
});
it('writes CSV with a BOM, blank nulls, quoted notes and spreadsheet guards', async () => {
  const { api } = setup();
  const { content } = await prepareMeasurements(api, 'csv', new AbortController().signal, vi.fn());
  expect(content.startsWith('\uFEFFid,measuredAt,weightKg,bodyFatPct,')).toBe(true);
  expect(content.split('\r\n')).toHaveLength(103);
  expect(content).toContain(',,0,,82.5,');
  expect(content).toContain('"\'=тест, ""нотатки""\nдругий рядок"');
});
it.each(['total', 'duplicate', 'order', 'missing', 'metadata', 'unauthorized', 'changed'])(
  'discards a partial file on %s',
  async (problem) => {
    const { api, client } = setup();
    GET.mockResolvedValueOnce(batch()).mockImplementationOnce(async () => {
      const last = batch(100);
      if (problem === 'total') return batch(100, 100, 102);
      if (problem === 'duplicate') last.data.data[0]!.id = entries[0]!.id;
      if (problem === 'order') last.data.data[0]!.measuredAt = time;
      if (problem === 'missing') last.data.data = [];
      if (problem === 'metadata') last.data.meta.take = 10;
      if (problem === 'unauthorized') return { response: { status: 403 } };
      if (problem === 'changed') {
        client.clear();
        client.setQueryData(key, { id: session.owner });
      }
      return last;
    });
    await expect(
      prepareMeasurements(api, 'csv', new AbortController().signal, vi.fn()),
    ).rejects.toThrow();
    expect(GET).toHaveBeenCalledTimes(2);
  },
);
async function controls() {
  const { api } = setup();
  const denied = vi.fn();
  const view = await render(
    <IntlProvider locale="uk" messages={getFlatMessages('uk')}>
      <MeasurementExport api={api} onDenied={denied} />
    </IntlProvider>,
  );
  return { view, denied };
}
it('hands off a complete file only on explicit export', async () => {
  const { view } = await controls();
  expect(GET).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('export-json'));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(JSON.parse(save.mock.calls[0]![0].content)).toEqual(entries);
});
it('discards a late response after cancellation', async () => {
  const { view } = await controls();
  let resume!: (result: ReturnType<typeof batch>) => void;
  GET.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
  );
  await fireEvent.press(view.getByTestId('export-csv'));
  expect(view.getByTestId('export-json').props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(view.getByText('Скасувати'));
  resume(batch());
  await cleanup();
  expect(save).not.toHaveBeenCalled();
  expect(GET).toHaveBeenCalledOnce();
});
it('signals denied access to the journal on a failed export', async () => {
  const { view, denied } = await controls();
  GET.mockResolvedValueOnce({ response: { status: 403 } });
  await fireEvent.press(view.getByTestId('export-csv'));
  await waitFor(() => expect(denied).toHaveBeenCalledWith(expect.objectContaining({ code: 403 })));
  expect(save).not.toHaveBeenCalled();
});
