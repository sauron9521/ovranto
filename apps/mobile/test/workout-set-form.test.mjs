import assert from 'node:assert/strict';
import { test } from 'vitest';

import {
  workoutSetDefaults,
  workoutSetFormSchema,
  workoutSetPayload,
} from '../src/features/workouts/lib/workout-set-form.ts';

const set = { status: 'PENDING', revision: 0 };
const empty = workoutSetDefaults(set);

test('workout set validation permits empty planned fields and converts comma decimals', () => {
  const parsed = workoutSetFormSchema.parse({
    ...empty,
    actualReps: ' 8 ',
    actualWeightKg: ' 62,5 ',
  });
  assert.deepEqual(workoutSetPayload(parsed, set), {
    status: 'COMPLETED',
    expectedRevision: 0,
    actualReps: 8,
    actualWeightKg: 62.5,
  });
  assert.deepEqual(workoutSetPayload(empty, set), {
    status: 'COMPLETED',
    expectedRevision: 0,
    actualReps: null,
    actualWeightKg: null,
  });
});

test('workout set validation rejects negative, zero, impossible and malformed input', () => {
  for (const invalid of [
    { actualReps: '0', actualWeightKg: '20' },
    { actualReps: '000', actualWeightKg: '20' },
    { actualReps: '-5', actualWeightKg: '20' },
    { actualReps: '2.5', actualWeightKg: '' },
    { actualReps: '1500', actualWeightKg: '10' },
    { actualReps: '8', actualWeightKg: '-1' },
    { actualReps: '8', actualWeightKg: '23.999' },
  ]) {
    assert.equal(workoutSetFormSchema.safeParse({ ...empty, ...invalid }).success, false);
  }
});

test('set metrics follow API bounds, decimal precision and blank semantics', () => {
  for (const [key, valid, invalid] of [
    ['actualWeightKg', ['0', '999999,99'], ['1000000', '.', ',', '1e2']],
    ['actualDurationSeconds', ['1', '604800'], ['0', '604801', '1.1']],
    ['actualDistanceMeters', ['0', '99999999.99'], ['-1', '100000000', '2.112']],
    ['restSeconds', ['0', '86400'], ['-1', '86401', '10.5']],
    ['rpe', ['1', '7,5', '10.0'], ['0', '10.1', '8.25']],
    ['rir', ['0', '10'], ['-1', '11', '0.5']],
    ['notes', ['a'.repeat(5000)], ['a'.repeat(5001)]],
  ]) {
    for (const input of valid)
      assert.equal(workoutSetFormSchema.safeParse({ ...empty, [key]: input }).success, true, key);
    for (const input of invalid)
      assert.equal(workoutSetFormSchema.safeParse({ ...empty, [key]: input }).success, false, key);
  }
});
