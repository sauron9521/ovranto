import { describe, expect, it } from 'vitest';
import {
  fieldsForSet,
  setNumberFields,
  setNumberRules,
  validateSet,
} from '@ovranto/api-client/prescription-fields';

describe('shared prescription form contract', () => {
  it('preserves nullable defaults and decimal conversion', () => {
    const fields = fieldsForSet();
    const blank = validateSet(fields);
    expect(blank).toEqual({
      setType: 'WORKING',
      notes: null,
      plannedReps: null,
      plannedWeightKg: null,
      plannedDurationSeconds: null,
      plannedDistanceMeters: null,
      restSeconds: null,
      targetRpe: null,
      targetRir: null,
    });
    const edited = {
      ...fields,
      plannedWeightKg: ' 62,50 ',
      targetRpe: '8.5',
      targetRir: '0',
      restSeconds: '0',
      notes: '  pause  ',
    };
    expect(validateSet(edited)).toEqual({
      ...blank,
      plannedWeightKg: 62.5,
      targetRpe: 8.5,
      targetRir: 0,
      restSeconds: 0,
      notes: 'pause',
    });
    expect(fieldsForSet(validateSet(edited))).toMatchObject({
      plannedWeightKg: '62.5',
      targetRir: '0',
      restSeconds: '0',
    });
  });

  it.each(setNumberFields)('preserves bounds for %s', (field) => {
    const [min, max, precision] = setNumberRules[field];
    for (const value of [min, max]) {
      expect(validateSet({ ...fieldsForSet(), [field]: String(value) })?.[field]).toBe(value);
    }
    for (const raw of [
      String(min - 1),
      String(max + 1),
      '1e2',
      '+1',
      'NaN',
      '1.' + '0'.repeat(precision + 1),
    ]) {
      expect(validateSet({ ...fieldsForSet(), [field]: raw })).toBeNull();
    }
  });

  it('rejects unsupported set types and oversized untrimmed notes', () => {
    expect(validateSet({ ...fieldsForSet(), setType: 'OTHER' })).toBeNull();
    expect(validateSet({ ...fieldsForSet(), notes: ' '.repeat(5001) })).toBeNull();
  });
});
