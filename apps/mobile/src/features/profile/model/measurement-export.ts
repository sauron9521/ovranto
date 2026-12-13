import { csvCell, type ExportFormat, type ExportFile } from '@ovranto/api-client/history-export';
import { metrics, type Measurement } from '../lib/measurements';
import { JournalError, type journalApi } from './measurement-api';

const columns = ['id', 'measuredAt', ...metrics, 'notes', 'createdAt', 'updatedAt'] as const;
function serialize(row: Measurement, format: ExportFormat) {
  if (format === 'json') return JSON.stringify(row);
  return columns.map((key) => csvCell(row[key])).join(',');
}

// The journal validates and allowlists each row, including normalized UTC timestamps.
// Keep the export outside the query cache and only hand off a complete file.
export async function prepareMeasurements(
  api: ReturnType<typeof journalApi>,
  format: ExportFormat,
  signal: AbortSignal,
  progress: (count: number, total: number) => void,
): Promise<ExportFile> {
  const ids = new Set<string>();
  const lines: string[] = [];
  let total: number | undefined;
  let previous = Infinity;
  for (let page = 1; ; page++) {
    if (signal.aborted) throw new JournalError('changed');
    const result = await api.history(page, signal, 100);
    if (signal.aborted) throw new JournalError('changed');
    total ??= result.meta.total;
    if (
      !total ||
      total !== result.meta.total ||
      result.meta.skip !== ids.size ||
      !result.data.length
    )
      throw new JournalError('invalid');
    for (const row of result.data) {
      const time = Date.parse(row.measuredAt);
      if (ids.has(row.id) || time > previous) throw new JournalError('invalid');
      ids.add(row.id);
      previous = time;
      lines.push(serialize(row, format));
    }
    progress(ids.size, total);
    if (ids.size === total) break;
  }
  if (signal.aborted) throw new JournalError('changed');
  if (!api.current()) throw new JournalError('changed');
  return {
    name: 'ovranto-measurements-' + new Date().toISOString().slice(0, 10) + '.' + format,
    mimeType: format === 'csv' ? 'text/csv' : 'application/json',
    content:
      format === 'csv'
        ? '\uFEFF' + columns.join(',') + '\r\n' + lines.join('\r\n') + '\r\n'
        : '[' + lines.join(',\n') + ']',
  };
}
