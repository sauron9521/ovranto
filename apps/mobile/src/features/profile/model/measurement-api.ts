import { readCompatibleApiRoute, writeCompatibleApiRoute } from '@ovranto/api-client';
import { focusManager, onlineManager, type QueryClient } from '@tanstack/react-query';

import type { createMobileApi } from '@/shared/api/client';
import { accountQueryKeys } from '@/shared/api/query-client';
import {
  historySchema,
  metrics,
  limits,
  statisticsSchema,
  utcDay,
  type MeasurementInput,
  type Metric,
  type Range,
} from '../lib/measurements';

type Api = ReturnType<typeof createMobileApi>;
export type JournalSession = {
  owner: string;
  getScopedApi: (current: () => boolean) => Api | null;
  signOut: () => Promise<void>;
};

export type Change =
  | { kind: 'create'; body: MeasurementInput }
  | { kind: 'edit'; id: string; body: MeasurementInput }
  | { kind: 'delete'; id: string };

export class JournalError extends Error {
  constructor(readonly code: number | 'offline' | 'changed' | 'invalid') {
    super('Measurement request failed');
  }
}

export function journalApi(client: QueryClient, session: JournalSession) {
  let mounted = false;
  function attach() {
    mounted = true;
    return () => {
      mounted = false;
    };
  }
  const key = accountQueryKeys.me(session.owner);
  const lookup = () => client.getQueryCache().find({ queryKey: key, exact: true });
  const epoch = lookup();
  const current = () =>
    Boolean(
      mounted &&
      epoch &&
      epoch === lookup() &&
      client.getQueryData<{ id: string }>(key)?.id === session.owner &&
      focusManager.isFocused(),
    );

  async function request<T extends { response: { status: number } }>(
    expected: number,
    signal: AbortSignal | undefined,
    send: (api: Api, active: () => boolean) => Promise<T>,
  ) {
    const active = () => current() && !signal?.aborted && onlineManager.isOnline();
    if (!onlineManager.isOnline()) throw new JournalError('offline');
    if (!active()) throw new JournalError('changed');
    const api = session.getScopedApi(active);
    if (!api) throw new JournalError('changed');
    const result = await send(api, active);
    if (!current() || signal?.aborted) throw new JournalError('changed');
    const status = result.response.status;
    if (status === 401) await session.signOut();
    if (status !== expected) throw new JournalError(status);
    return result;
  }

  async function history(page: number, signal: AbortSignal, limit: 3 | 10 | 100 = 10) {
    const result = await request(200, signal, (api) =>
      readCompatibleApiRoute('/v1/body-measurements', signal, (v1) =>
        api.GET(v1 ? '/v1/body-measurements' : '/body-measurements', {
          signal,
          params: { query: { page, limit } },
        }),
      ),
    );
    const { data } = historySchema.safeParse(result.data);
    if (
      !data ||
      data.meta.take !== limit ||
      data.meta.skip !== (page - 1) * limit ||
      data.meta.totalPages !== Math.ceil(data.meta.total / limit) ||
      data.data.length !== Math.max(0, Math.min(limit, data.meta.total - data.meta.skip)) ||
      data.data.some((row, i, rows) => i > 0 && row.measuredAt > rows[i - 1]!.measuredAt) ||
      new Set(data.data.map((row) => row.id)).size !== data.data.length
    )
      throw new JournalError('invalid');
    return data;
  }

  async function trend(metric: Metric, range: Range, signal: AbortSignal) {
    const result = await request(200, signal, (api) =>
      readCompatibleApiRoute('/v1/body-measurements/statistics', signal, (v1) =>
        api.GET(v1 ? '/v1/body-measurements/statistics' : '/body-measurements/statistics', {
          signal,
          params: { query: { metric, range } },
        }),
      ),
    );
    const { data } = statisticsSchema.safeParse(result.data);
    const [min, max, unit] = limits[metric];
    if (!data || data.metric !== metric || data.range !== range || data.unit !== unit)
      throw new JournalError('invalid');
    const end = utcDay(data.asOf);
    const days = data.series.map((point) => utcDay(point.measuredAt));
    if (
      days.some(
        (day, i) => day > end || day <= end - parseInt(range, 10) || (i > 0 && day <= days[i - 1]!),
      ) ||
      [...data.series, data.latest].some(
        (point) => point && (point.value < min || point.value > max),
      )
    )
      throw new JournalError('invalid');
    return data;
  }

  async function summary(signal: AbortSignal) {
    const [recent, weight] = await Promise.all([
      history(1, signal, 3),
      trend('weightKg', '30d', signal),
    ]);
    if (!current() || signal.aborted) throw new JournalError('changed');
    // Do not place journal notes or audit fields in the Home query cache.
    const readings = recent.data.map((row) => ({
      id: row.id,
      measuredAt: row.measuredAt,
      values: metrics.flatMap((metric) => {
        const value = row[metric];
        return value === null ? [] : [{ metric, value }];
      }),
    }));
    return { readings, weight };
  }

  async function write(change: Change) {
    if (change.kind === 'create') {
      const result = await request(201, undefined, (api, active) =>
        writeCompatibleApiRoute(
          'POST',
          '/body-measurements',
          (uri) => api.POST(uri, { body: change.body }),
          active,
        ),
      );
      if (!result.data?.id) throw new JournalError('invalid');
      return;
    }
    const params = { path: { id: change.id } };
    const route = { template: '/body-measurements/{id}', pathParams: params.path } as const;
    if (change.kind === 'delete') {
      await request(204, undefined, (api, active) =>
        writeCompatibleApiRoute('DELETE', route, (uri) => api.DELETE(uri, { params }), active),
      );
      return;
    }
    const result = await request(200, undefined, (api, active) =>
      writeCompatibleApiRoute(
        'PATCH',
        route,
        (uri) => api.PATCH(uri, { params, body: change.body }),
        active,
      ),
    );
    if (result.data?.id !== change.id) throw new JournalError('invalid');
  }

  return { history, summary, trend, write, current, attach };
}
