import { readCompatibleApiRoute } from '@ovranto/api-client';
import type { createMobileApi } from '@/shared/api/client';
import type { ExportFile, ExportFormat } from '@/shared/lib/export-file';
import {
  csvHeader,
  pageSchema,
  pageSize,
  recordedResults,
  workoutCsv,
} from '../lib/workout-export';

export class HistoryExportError extends Error {
  constructor(readonly code: number | 'changed' | 'invalid' | 'empty' | 'offline') {
    super('Could not export workout history');
  }
}

type Request = {
  owner: string;
  api: ReturnType<typeof createMobileApi>;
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
      if (row.athleteId !== owner || ids.has(row.id) || time > previous)
        throw new HistoryExportError('invalid');
      previous = time;
      ids.add(row.id);
      const workout = recordedResults(row);
      lines.push(
        format === 'json' ? JSON.stringify(workout) : workoutCsv(workout, ids.size, exportedAt),
      );
    }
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
