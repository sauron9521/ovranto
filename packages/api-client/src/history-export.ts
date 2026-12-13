import { readCompatibleApiRoute } from './errors';
import type { GymApiClient, operations } from './index';
import type { ExportFile, ExportFormat } from './export-file';
import {
  singleWorkoutSchema,
  csvHeader,
  pageSchema,
  pageSize,
  recordedResults,
  workoutCsv,
} from './workout-export';

export { csvCell, type ExportFormat, type ExportFile } from './export-file';

export class HistoryExportError extends Error {
  constructor(readonly code: number | 'owner' | 'changed' | 'invalid' | 'empty' | 'offline') {
    super('Could not export workout history');
  }
}

type Request = {
  owner: string;
  api: Pick<GymApiClient, 'GET'>;
  verifyOwner?: (signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  current: () => boolean;
  format: ExportFormat;
  progress: (count: number, total: number) => void;
};

export async function prepareWorkoutHistory({
  owner,
  api,
  signal,
  current,
  verifyOwner,
  format,
  progress,
}: Request): Promise<ExportFile> {
  const ids = new Set<string>();
  const lines: string[] = [];
  const exportedAt = new Date().toISOString();
  let total: number | undefined;
  let previous = Infinity;
  function check() {
    if (signal.aborted || !current()) throw new HistoryExportError('changed');
  }
  for (let page = 1; ; page++) {
    const result = await readCompatibleApiRoute('/v1/workouts', signal, (versioned) => {
      check();
      return api.GET(versioned ? '/v1/workouts' : '/workouts', {
        signal,
        cache: 'no-store',
        params: {
          query: {
            page,
            limit: pageSize,
            view: 'full',
            status: 'COMPLETED',
            sort: 'completedAtDesc',
          },
        },
      });
    });
    check();
    if (result.response.status !== 200) throw new HistoryExportError(result.response.status);
    const { data } = pageSchema.safeParse(result.data);
    if (!data) throw new HistoryExportError('invalid');
    const { meta } = data;
    total ??= meta.total;
    if (
      total !== meta.total ||
      meta.skip !== ids.size ||
      meta.totalPages !== Math.ceil(total / pageSize) ||
      data.data.length !== Math.min(pageSize, total - ids.size)
    )
      throw new HistoryExportError('invalid');
    if (!total) throw new HistoryExportError('empty');
    for (const row of data.data) {
      const time = row.completedAt === null ? -Infinity : Date.parse(row.completedAt);
      if (row.athleteId !== owner) throw new HistoryExportError('owner');
      if (ids.has(row.id) || time > previous) throw new HistoryExportError('invalid');
      previous = time;
      ids.add(row.id);
      const workout = recordedResults(row);
      lines.push(
        format === 'json' ? JSON.stringify(workout) : workoutCsv(workout, ids.size, exportedAt),
      );
    }
    // Web cookies can change in another tab, including during the last page.
    if (verifyOwner) await verifyOwner(signal);
    check();
    progress(ids.size, total);
    if (ids.size === total) break;
  }
  check();
  const json = format === 'json';
  return {
    name: 'ovranto-workouts-' + exportedAt.slice(0, 10) + '.' + format,
    mimeType: json ? 'application/json' : 'text/csv',
    content: json
      ? '{"schemaVersion":1,"exportedAt":"' +
        exportedAt +
        '","workouts":[' +
        lines.join(',\n') +
        ']}'
      : '\uFEFF' + csvHeader + '\r\n' + lines.join('\r\n') + '\r\n',
  };
}

export type WorkoutResult =
  operations['WorkoutsController_exportCompleted_v1']['responses'][200]['content']['application/json'];

export async function readWorkoutResult({
  api,
  id,
  locale,
  signal,
  current,
  verifyOwner,
}: Pick<Request, 'api' | 'signal' | 'current' | 'verifyOwner'> & {
  id: string;
  locale: 'uk' | 'en';
}): Promise<WorkoutResult> {
  const check = () => {
    if (signal.aborted || !current()) throw new HistoryExportError('changed');
  };
  const path = '/v1/workouts/' + encodeURIComponent(id) + '/export';
  const result = await readCompatibleApiRoute(path, signal, (versioned) => {
    check();
    return api.GET(versioned ? '/v1/workouts/{id}/export' : '/workouts/{id}/export', {
      signal,
      cache: 'no-store',
      params: { path: { id }, query: { locale } },
    });
  });
  check();
  if (result.response.status !== 200) throw new HistoryExportError(result.response.status);
  const { data } = singleWorkoutSchema.safeParse(result.data);
  if (!data) throw new HistoryExportError('invalid');
  if (verifyOwner) await verifyOwner(signal);
  check();
  return data;
}

export function workoutResultFile(result: WorkoutResult, format: 'txt' | 'json'): ExportFile {
  const date = result.workout.completedAt?.slice(0, 10);
  return {
    name: 'ovranto-workouts-result' + (date ? '-' + date : '') + '.' + format,
    mimeType: format === 'json' ? 'application/json' : 'text/plain',
    content: format === 'json' ? JSON.stringify(result, null, 2) : result.text,
  };
}
