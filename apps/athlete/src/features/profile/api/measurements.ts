import { queryOptions, onlineManager } from '@tanstack/react-query';
import { readCompatibleApiRoute, writeCompatibleApiRoute } from '@ovranto/api-client';
import { webApi } from '@shared/api/client';
import { readWebAccount } from '@shared/api/account-read';
import {
  limits,
  statisticsSchema,
  measurementReading,
  utcDay,
  type Metric,
  type Range,
  type MeasurementInput,
} from '../lib/measurements';

const path = '/body-measurements';
const itemPath = '/body-measurements/{id}';
export const measurementKey = (owner: string) => ['body-measurements', owner] as const;

export class MeasurementError extends Error {
  constructor(
    readonly status?: number,
    readonly changed = false,
  ) {
    super('Measurement request failed');
  }
}

async function checkOwner(owner: string, signal?: AbortSignal) {
  const { data, response } = await readWebAccount(signal);
  if (response.status !== 200 || !data) throw new MeasurementError(response.status);
  if (data.id !== owner) throw new MeasurementError(undefined, true);
}

async function fetchPage(page: number, limit: number, signal: AbortSignal) {
  const { response, data } = await readCompatibleApiRoute('/v1/body-measurements', signal, (v1) =>
    webApi.GET(v1 ? '/v1/body-measurements' : path, {
      signal,
      params: { query: { page, limit } },
    }),
  );
  if (response.status !== 200 || !data || !Array.isArray(data.data) || !data.meta)
    throw new MeasurementError(response.status);
  return data;
}

export async function readMeasurementPage(
  owner: string,
  page: number,
  limit: number,
  signal: AbortSignal,
) {
  const data = await fetchPage(page, limit, signal);
  await checkOwner(owner, signal);
  return data;
}

export function historyOptions(owner: string, page: number) {
  return queryOptions({
    queryKey: [...measurementKey(owner), 'history', page],
    async queryFn({ signal }) {
      return readMeasurementPage(owner, page, 10, signal);
    },
    retry: false,
    gcTime: 0,
  });
}

async function fetchTrend(metric: Metric, range: Range, signal: AbortSignal) {
  const result = await readCompatibleApiRoute('/v1/body-measurements/statistics', signal, (v1) =>
    webApi.GET(v1 ? '/v1/body-measurements/statistics' : '/body-measurements/statistics', {
      signal,
      params: { query: { metric, range } },
    }),
  );
  if (result.response.status !== 200) throw new MeasurementError(result.response.status);
  const { data } = statisticsSchema.safeParse(result.data);
  if (!data || data.metric !== metric || data.range !== range || data.unit !== limits[metric][2])
    throw new MeasurementError();
  const lastDay = utcDay(data.asOf);
  const days = data.series.map((item) => utcDay(item.measuredAt));
  if (
    days.some(
      (day, index) =>
        day > lastDay ||
        day <= lastDay - parseInt(range, 10) ||
        (index > 0 && day <= days[index - 1]),
    )
  )
    throw new MeasurementError();
  return data;
}

export function trendOptions(owner: string, metric: Metric, range: Range) {
  return queryOptions({
    queryKey: [...measurementKey(owner), 'statistics', metric, range],
    async queryFn({ signal }) {
      const data = await fetchTrend(metric, range, signal);
      await checkOwner(owner, signal);
      return data;
    },
    retry: false,
    gcTime: 0,
  });
}

export function measurementSummaryOptions(owner: string) {
  return queryOptions({
    queryKey: [...measurementKey(owner), 'summary', '30d'],
    async queryFn({ signal }) {
      const limit = 3;
      const [page, trend] = await Promise.all([
        fetchPage(1, limit, signal),
        fetchTrend('weightKg', '30d', signal),
      ]);
      // Recheck the active owner after both reads, before caching either result.
      await checkOwner(owner, signal);
      const { total, skip, take } = page.meta;
      if (
        !Number.isSafeInteger(total) ||
        total < 0 ||
        skip !== 0 ||
        take !== limit ||
        page.data.length !== Math.min(total, limit)
      )
        throw new MeasurementError();
      const recent = measurementReading.array().safeParse(page.data);
      if (
        !recent.success ||
        new Set(recent.data.map((entry) => entry.id)).size !== recent.data.length ||
        recent.data.some((entry, i, rows) => i > 0 && entry.measuredAt > rows[i - 1].measuredAt)
      )
        throw new MeasurementError();
      return { trend, recent: recent.data };
    },
    retry: false,
    refetchOnWindowFocus: 'always',
    gcTime: 0,
  });
}

export type MeasurementAction =
  | { kind: 'create'; body: MeasurementInput }
  | { kind: 'edit'; id: string; body: MeasurementInput }
  | { kind: 'delete'; id: string };

export async function writeMeasurement(
  owner: string,
  action: MeasurementAction,
  current: () => boolean,
) {
  async function verify() {
    if (!current() || !onlineManager.isOnline()) throw new MeasurementError();
    await checkOwner(owner);
    if (!current() || !onlineManager.isOnline()) throw new MeasurementError();
  }
  await verify();
  if (action.kind === 'create') {
    const { data, response } = await writeCompatibleApiRoute(
      'POST',
      path,
      async (uri) => {
        if (uri === path) await verify();
        return webApi.POST(uri, { body: action.body });
      },
      current,
    );
    if (response.status !== 201 || !data?.id) throw new MeasurementError(response.status);
    return;
  }
  const params = { path: { id: action.id } };
  const route = { template: itemPath, pathParams: params.path } as const;
  if (action.kind === 'edit') {
    const { data, response } = await writeCompatibleApiRoute(
      'PATCH',
      route,
      async (uri) => {
        if (uri === itemPath) await verify();
        return webApi.PATCH(uri, { params, body: action.body });
      },
      current,
    );
    if (response.status !== 200 || data?.id !== action.id)
      throw new MeasurementError(response.status);
    return;
  }
  const { response } = await writeCompatibleApiRoute(
    'DELETE',
    route,
    async (uri) => {
      if (uri === itemPath) await verify();
      return webApi.DELETE(uri, { params });
    },
    current,
  );
  if (response.status !== 204) throw new MeasurementError(response.status);
}
