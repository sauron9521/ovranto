import { z } from 'zod';
import {
  measurementReading,
  measurementTimestamp,
  metrics,
  type Measurement,
} from './measurements';

export type ExportFormat = 'csv' | 'json';

// Only include fields in the public measurement contract, even if the API adds more.
export const exportRow = measurementReading.safeExtend({
  notes: z.string().max(500).nullable(),
  createdAt: measurementTimestamp,
  updatedAt: measurementTimestamp,
});

const columns = ['id', 'measuredAt', ...metrics, 'notes', 'createdAt', 'updatedAt'] as const;

export const csvHeader = '\uFEFF' + columns.join(',') + '\r\n';

function csvCell(value: string | number | null) {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  // Quoting alone does not keep a spreadsheet from interpreting a note as a formula.
  const text = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function csvRow(row: Measurement) {
  return columns.map((key) => csvCell(row[key])).join(',') + '\r\n';
}
