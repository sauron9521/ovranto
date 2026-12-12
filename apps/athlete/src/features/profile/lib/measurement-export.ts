import { z } from 'zod';
import { limits, metrics, type Metric, type Measurement } from './measurements';

export type ExportFormat = 'csv' | 'json';

const timestamp = z.iso.datetime({ offset: true }).transform((raw) => new Date(raw).toISOString());
const numericFields = Object.fromEntries(
  metrics.map((key) => {
    const [min, max] = limits[key];
    return [key, z.number().min(min).max(max).nullable()];
  }),
) as Record<Metric, z.ZodNullable<z.ZodNumber>>;

// Only include fields in the public measurement contract, even if the API adds more.
export const exportRow = z
  .object({
    id: z.uuid(),
    measuredAt: timestamp,
    ...numericFields,
    notes: z.string().max(500).nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .refine((row) => metrics.some((key) => row[key] !== null));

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
