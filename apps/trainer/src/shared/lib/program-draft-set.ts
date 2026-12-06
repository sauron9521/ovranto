import type { operations } from '@ovranto/api-client';

type Version =
  operations['TrainingProgramVersionsController_findVersion_v1']['responses'][200]['content']['application/json'];
type ApiSet = Version['workouts'][number]['exercises'][number]['sets'][number];
type AddBody =
  operations['TrainingProgramSetsController_addSet_v1']['requestBody']['content']['application/json'];
export type SetValues = Required<AddBody>;
export type DraftSet = Pick<ApiSet, 'id' | 'setNumber'> & SetValues;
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

/** Validate the API's decimal-string representation before projecting editable values. */
export function parseDraftSet(value: unknown, exerciseId: string): DraftSet | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<ApiSet>;
  if (
    typeof row.id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id) ||
    row.programExerciseId !== exerciseId ||
    typeof row.setNumber !== 'number' ||
    !Number.isSafeInteger(row.setNumber) ||
    row.setNumber < 1 ||
    !row.setType ||
    !setTypes.includes(row.setType) ||
    (row.notes !== null && typeof row.notes !== 'string')
  )
    return null;
  const fields = fieldsForSet();
  fields.setType = row.setType;
  fields.notes = row.notes ?? '';
  for (const field of setNumberFields) {
    const raw = row[field];
    if (raw === null) continue;
    const decimal = setNumberRules[field][2] > 0;
    if (decimal ? typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw) : typeof raw !== 'number')
      return null;
    fields[field] = String(raw);
  }
  const values = validateSet(fields);
  return values
    ? { ...values, notes: row.notes ?? null, id: row.id, setNumber: row.setNumber }
    : null;
}
