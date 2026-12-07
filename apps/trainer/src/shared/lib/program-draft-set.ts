import type { operations } from '@ovranto/api-client';
import {
  fieldsForSet,
  setNumberFields,
  setNumberRules,
  setTypes,
  validateSet,
  type SetFields,
  type SetValues,
} from '@ovranto/api-client/prescription-fields';

export { fieldsForSet, setNumberFields, setNumberRules, setTypes, validateSet };
export type { SetFields, SetValues, SetNumberField } from '@ovranto/api-client/prescription-fields';

type Version =
  operations['TrainingProgramVersionsController_findVersion_v1']['responses'][200]['content']['application/json'];
type ApiSet = Version['workouts'][number]['exercises'][number]['sets'][number];
export type DraftSet = Pick<ApiSet, 'id' | 'setNumber'> & SetValues;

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
