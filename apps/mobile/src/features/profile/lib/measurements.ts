import { z } from 'zod';
import type { operations } from '@ovranto/api-client';

export type Measurement =
  operations['BodyMeasurementsController_create_v1']['responses'][201]['content']['application/json'];
export type MeasurementInput =
  operations['BodyMeasurementsController_create_v1']['requestBody']['content']['application/json'];
type Statistics =
  operations['BodyMeasurementsController_statistics_v1']['responses'][200]['content']['application/json'];
export type Metric = Statistics['metric'];
export type Range = Statistics['range'];
export const limits = {
  weightKg: [1, 600, 'kg'],
  bodyFatPct: [0, 100, '%'],
  chestCm: [1, 400, 'cm'],
  waistCm: [1, 400, 'cm'],
  hipsCm: [1, 400, 'cm'],
  armCm: [1, 200, 'cm'],
  thighCm: [1, 250, 'cm'],
} as const satisfies Record<Metric, readonly [number, number, Statistics['unit']]>;
export const metrics = Object.keys(limits) as Metric[];

const measurementTimestamp = z.iso
  .datetime({ offset: true })
  .transform((raw) => new Date(raw).toISOString());
const numericFields = Object.fromEntries(
  metrics.map((key) => {
    const [min, max] = limits[key];
    return [key, z.number().min(min).max(max).nullable()];
  }),
) as Record<Metric, z.ZodNullable<z.ZodNumber>>;

const measurementReading = z
  .object({
    id: z.uuid(),
    measuredAt: measurementTimestamp,
    ...numericFields,
    notes: z.string().max(500).nullable(),
    createdAt: measurementTimestamp,
    updatedAt: measurementTimestamp,
  })
  .refine((row) => metrics.some((key) => row[key] !== null));

export const historySchema = z.object({
  data: measurementReading.array().max(100),
  meta: z.object({
    total: z.number().int().nonnegative(),
    skip: z.number().int().nonnegative(),
    take: z.number().int().min(1).max(100),
    totalPages: z.number().int().nonnegative(),
  }),
});

function parseLocalTime(raw: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(raw);
  if (!match) return new Date(NaN);
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
}

export function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
}

export function measurementDefaults(entry?: Measurement) {
  return {
    ...(Object.fromEntries(metrics.map((key) => [key, String(entry?.[key] ?? '')])) as Record<
      Metric,
      string
    >),
    measuredAt: localMinute(entry ? new Date(entry.measuredAt) : new Date()),
    notes: entry?.notes ?? '',
  };
}
export function measurementSchema(messages: {
  required: string;
  date: string;
  notes: string;
  invalid: (min: number, max: number) => string;
}) {
  const fields = Object.fromEntries(
    metrics.map((key) => {
      const [min, max] = limits[key];
      return [
        key,
        z
          .string()
          .trim()
          .refine(
            (raw) => {
              const n = Number(raw.replace(',', '.'));
              return !raw || (/^\d+(?:[.,]\d{1,2})?$/.test(raw) && n >= min && n <= max);
            },
            messages.invalid(min, max),
          ),
      ];
    }),
  ) as Record<Metric, z.ZodString>;
  return z
    .object({
      ...fields,
      measuredAt: z.string().refine((raw) => {
        const date = parseLocalTime(raw);
        return (
          date.getTime() >= Date.UTC(1900, 0, 1) &&
          date.getTime() <= Date.now() + 60_000 &&
          localMinute(date) === raw
        );
      }, messages.date),
      notes: z.string().trim().max(500, messages.notes),
    })
    .refine((values) => metrics.some((key) => values[key] !== ''), {
      path: ['weightKg'],
      message: messages.required,
    });
}

export function measurementChanges(
  values: ReturnType<typeof measurementDefaults>,
  entry?: Measurement,
): MeasurementInput {
  const body: MeasurementInput = {};
  for (const key of metrics) {
    const raw = values[key].trim();
    const value = raw ? Number(raw.replace(',', '.')) : null;
    if (value !== (entry?.[key] ?? null)) body[key] = value;
  }
  const notes = values.notes.trim() || null;
  if (notes !== (entry?.notes ?? null)) body.notes = notes;
  // Keep the original seconds, milliseconds and UTC offset on unrelated edits.
  if (!entry || localMinute(new Date(entry.measuredAt)) !== values.measuredAt)
    body.measuredAt = parseLocalTime(values.measuredAt).toISOString();
  return body;
}

const point = z.object({
  measuredAt: z.iso.datetime({ offset: true }),
  value: z.number().nonnegative(),
});
export const statisticsSchema = z.object({
  metric: z.enum(metrics),
  range: z.enum(['7d', '30d', '90d']),
  unit: z.enum(['kg', 'cm', '%']),
  asOf: z.iso.datetime({ offset: true }),
  latest: point.nullish(),
  changes: z.record(z.string(), z.object({ delta: z.number().nullable() })),
  series: z.array(point).max(90),
});

export type Trend = z.infer<typeof statisticsSchema>;
export const utcDay = (value: string) => Math.floor(Date.parse(value) / 86_400_000);
export function chartPoints(trend: Trend) {
  const lastDay = utcDay(trend.asOf);
  const span = parseInt(trend.range, 10) - 1;
  const values = trend.series.map((item) => item.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  return trend.series.map((item) => ({
    ...item,
    x: 8 + 304 * (1 - (lastDay - utcDay(item.measuredAt)) / span),
    y: high === low ? 60 : 110 - (100 * (item.value - low)) / (high - low),
  }));
}
