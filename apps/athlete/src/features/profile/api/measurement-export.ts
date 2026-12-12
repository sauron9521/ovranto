import { csvHeader, csvRow, exportRow, type ExportFormat } from '../lib/measurement-export';
import { MeasurementError, readMeasurementPage } from './measurements';

const limit = 100;

export async function exportMeasurements(
  owner: string,
  format: ExportFormat,
  signal: AbortSignal,
  progress: (count: number, total: number) => void,
) {
  const ids = new Set<string>();
  const parts: BlobPart[] = [format === 'csv' ? csvHeader : '['];
  let total: number | undefined;
  let lastTime = Infinity;
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const { data, meta } = await readMeasurementPage(owner, page, limit, signal);
    signal.throwIfAborted();
    total ??= meta.total;
    if (
      !Number.isSafeInteger(total) ||
      total < 1 ||
      meta.total !== total ||
      meta.skip !== ids.size ||
      meta.take !== limit ||
      meta.totalPages !== Math.ceil(total / limit) ||
      data.length !== Math.min(limit, total - ids.size)
    )
      throw new MeasurementError();

    const lines = data.map((item) => {
      const result = exportRow.safeParse(item);
      if (!result.success) throw new MeasurementError();
      const row = result.data;
      const time = Date.parse(row.measuredAt);
      if (ids.has(row.id) || time > lastTime) throw new MeasurementError();
      lastTime = time;
      ids.add(row.id);
      if (format === 'csv') return csvRow(row);
      return (ids.size > 1 ? ',\n' : '') + JSON.stringify(row);
    });
    parts.push(new Blob(lines));
    progress(ids.size, total);
    if (ids.size === total) break;
  }
  if (format === 'json') parts.push(']');
  return new Blob(parts, {
    type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
  });
}
