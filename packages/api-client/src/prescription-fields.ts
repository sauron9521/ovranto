import type { operations } from './generated/schema.js';

type AddBody =
  operations['TrainingProgramSetsController_addSet_v1']['requestBody']['content']['application/json'];
export type SetValues = Required<AddBody>;

export const setTypes = [
  'WARMUP',
  'WORKING',
  'DROP_SET',
  'AMRAP',
] as const satisfies readonly SetValues['setType'][];

export const setNumberRules = {
  plannedReps: [1, 1000, 0],
  plannedWeightKg: [0, 999999.99, 2],
  plannedDurationSeconds: [1, 604800, 0],
  plannedDistanceMeters: [0, 99999999.99, 2],
  restSeconds: [0, 86400, 0],
  targetRpe: [1, 10, 1],
  targetRir: [0, 10, 0],
} as const;
export type SetNumberField = keyof typeof setNumberRules;
export const setNumberFields = Object.keys(setNumberRules) as SetNumberField[];
export type SetFields = Record<SetNumberField, string> & {
  setType: SetValues['setType'];
  notes: string;
};

function validNumber(field: SetNumberField, value: string): number | null {
  const [min, max, precision] = setNumberRules[field];
  const pattern = precision ? new RegExp('^\\d+(?:[.,]\\d{1,' + precision + '})?$') : /^\d+$/;
  const n = Number(value.replace(',', '.'));
  return pattern.test(value) && Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function fieldsForSet(set?: SetValues): SetFields {
  return {
    setType: set?.setType ?? 'WORKING',
    notes: set?.notes ?? '',
    plannedReps: String(set?.plannedReps ?? ''),
    plannedWeightKg: String(set?.plannedWeightKg ?? ''),
    plannedDurationSeconds: String(set?.plannedDurationSeconds ?? ''),
    plannedDistanceMeters: String(set?.plannedDistanceMeters ?? ''),
    restSeconds: String(set?.restSeconds ?? ''),
    targetRpe: String(set?.targetRpe ?? ''),
    targetRir: String(set?.targetRir ?? ''),
  };
}

export function validateSet(fields: SetFields): SetValues | null {
  if (!setTypes.includes(fields.setType) || fields.notes.length > 5000) return null;
  const values: SetValues = {
    setType: fields.setType,
    notes: fields.notes.trim() || null,
    plannedReps: null,
    plannedWeightKg: null,
    plannedDurationSeconds: null,
    plannedDistanceMeters: null,
    restSeconds: null,
    targetRpe: null,
    targetRir: null,
  };
  for (const field of setNumberFields) {
    const raw = fields[field].trim();
    if (!raw) continue;
    const parsed = validNumber(field, raw);
    if (parsed === null) return null;
    values[field] = parsed;
  }
  return values;
}
