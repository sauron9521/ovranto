import { describe, expect, it } from 'vitest';

import {
  buildMobileMultiWorkoutBody,
  mobileMultiWorkoutFormSchema,
  resolveMultiWorkoutCreationAttempt,
} from '../src/features/workouts/lib/create-workout-schema.ts';

const exercise1 = '11111111-1111-4111-8111-111111111111';
const exercise2 = '22222222-2222-4222-8222-222222222222';
const form = {
  title: '  Спина ',
  exercises: [
    {
      exerciseId: exercise1,
      sets: [
        { reps: '8', weightKg: '62,5' },
        { reps: '10', weightKg: '' },
      ],
    },
    { exerciseId: exercise2, sets: [{ reps: '12', weightKg: '50' }] },
  ],
};

describe('mobile multi-exercise workout builder', () => {
  it('validates and converts sets with decimal weights into the typed API payload', () => {
    const parsed = mobileMultiWorkoutFormSchema.parse(form);
    expect(buildMobileMultiWorkoutBody(parsed)).toEqual({
      title: 'Спина',
      exercises: [
        {
          exerciseId: exercise1,
          sets: [
            { setType: 'WORKING', plannedReps: 8, plannedWeightKg: 62.5 },
            { setType: 'WORKING', plannedReps: 10 },
          ],
        },
        {
          exerciseId: exercise2,
          sets: [{ setType: 'WORKING', plannedReps: 12, plannedWeightKg: 50 }],
        },
      ],
    });
  });

  it('supports one exercise and one set through the active multi-workout path', () => {
    const parsed = mobileMultiWorkoutFormSchema.parse({
      title: '  Single exercise ',
      exercises: [{ exerciseId: exercise1, sets: [{ reps: '12', weightKg: '' }] }],
    });
    expect(buildMobileMultiWorkoutBody(parsed)).toEqual({
      title: 'Single exercise',
      exercises: [
        {
          exerciseId: exercise1,
          sets: [{ setType: 'WORKING', plannedReps: 12 }],
        },
      ],
    });
  });

  it('rejects missing exercises, empty sets, invalid reps and weights', () => {
    const invalid = [
      { ...form, exercises: [] },
      { ...form, exercises: [{ exerciseId: exercise1, sets: [] }] },
      { ...form, exercises: [{ exerciseId: 'not-a-uuid', sets: form.exercises[0].sets }] },
      { ...form, exercises: [{ exerciseId: exercise1, sets: [{ reps: '1.5', weightKg: '' }] }] },
      { ...form, exercises: [{ exerciseId: exercise1, sets: [{ reps: '0', weightKg: '' }] }] },
      { ...form, exercises: [{ exerciseId: exercise1, sets: [{ reps: '1001', weightKg: '' }] }] },
      { ...form, exercises: [{ exerciseId: exercise1, sets: [{ reps: '10', weightKg: '-2' }] }] },
      {
        ...form,
        exercises: [{ exerciseId: exercise1, sets: [{ reps: '10', weightKg: '10.123' }] }],
      },
      {
        ...form,
        exercises: [{ exerciseId: exercise1, sets: [{ reps: '10', weightKg: '1000000' }] }],
      },
    ];
    for (const entry of invalid) {
      expect(mobileMultiWorkoutFormSchema.safeParse(entry).success).toBe(false);
    }
  });

  it('accepts exact API boundaries: 50 exercises, 100 sets, and zero weight', () => {
    const sets = Array.from({ length: 100 }, () => ({ reps: '1000', weightKg: '0' }));
    const exercises = Array.from({ length: 50 }, () => ({
      exerciseId: exercise1,
      sets,
    }));
    expect(mobileMultiWorkoutFormSchema.safeParse({ title: 'Valid', exercises }).success).toBe(
      true,
    );
    expect(
      mobileMultiWorkoutFormSchema.safeParse({
        title: 'Valid',
        exercises: [...exercises, exercises[0]],
      }).success,
    ).toBe(false);
    expect(
      mobileMultiWorkoutFormSchema.safeParse({
        title: 'Valid',
        exercises: [{ exerciseId: exercise1, sets: [...sets, sets[0]] }],
      }).success,
    ).toBe(false);
  });

  it('reuses idempotency key for the same canonical payload and replaces it after edits', () => {
    let keys = 0;
    const key = () => `mobile-key-${++keys}`;
    const parsed = mobileMultiWorkoutFormSchema.parse(form);
    const initial = resolveMultiWorkoutCreationAttempt(parsed, null, key);
    const replay = resolveMultiWorkoutCreationAttempt({ ...parsed, title: 'Спина' }, initial, key);
    const changed = resolveMultiWorkoutCreationAttempt(
      {
        ...parsed,
        exercises: [{ ...parsed.exercises[0], sets: [{ reps: '7', weightKg: '' }] }],
      },
      replay,
      key,
    );
    expect(replay.key).toBe(initial.key);
    expect(changed.key).not.toBe(initial.key);
    expect(keys).toBe(2);
  });
});

describe('planned effort, rest, duration and distance', () => {
  const workout = (...sets) => ({
    title: 'Intervals',
    exercises: [{ exerciseId: exercise1, sets }],
  });
  const empty = { reps: '', weightKg: '' };

  it('supports mixed sets, endurance-only plans, zeros and decimal commas without fabricated reps', () => {
    const parsed = mobileMultiWorkoutFormSchema.parse(
      workout(
        {
          ...empty,
          durationSeconds: '60',
          distanceMeters: '250,50',
          restSeconds: '0',
          targetRpe: '7,5',
          targetRir: '0',
        },
        { ...empty, durationSeconds: '604800' },
        { ...empty, distanceMeters: '99999999.99' },
        {
          reps: '8',
          weightKg: '0',
          durationSeconds: '',
          distanceMeters: '0',
          restSeconds: '86400',
          targetRpe: '10',
          targetRir: '10',
        },
      ),
    );
    expect(buildMobileMultiWorkoutBody(parsed).exercises[0].sets).toStrictEqual([
      {
        setType: 'WORKING',
        plannedDurationSeconds: 60,
        plannedDistanceMeters: 250.5,
        restSeconds: 0,
        targetRpe: 7.5,
        targetRir: 0,
      },
      { setType: 'WORKING', plannedDurationSeconds: 604800 },
      { setType: 'WORKING', plannedDistanceMeters: 99999999.99 },
      {
        setType: 'WORKING',
        plannedReps: 8,
        plannedWeightKg: 0,
        plannedDistanceMeters: 0,
        restSeconds: 86400,
        targetRpe: 10,
        targetRir: 10,
      },
    ]);
  });

  it('rejects empty plans, out-of-range values and excess precision', () => {
    for (const set of [
      empty,
      { ...empty, restSeconds: '60', targetRpe: '7' },
      { ...empty, weightKg: '40' },
    ]) {
      expect(mobileMultiWorkoutFormSchema.safeParse(workout(set)).success).toBe(false);
    }
    for (const [field, values] of Object.entries({
      durationSeconds: ['0', '-1', '0.5', '604801', '1e2'],
      distanceMeters: ['-1', '1,123', '100000000', 'NaN'],
      restSeconds: ['-1', '0.1', '86401'],
      targetRpe: ['0', '10.1', '9,55'],
      targetRir: ['-1', '1.5', '11'],
    })) {
      for (const value of values)
        expect(
          mobileMultiWorkoutFormSchema.safeParse(workout({ ...empty, reps: '5', [field]: value }))
            .success,
          field,
        ).toBe(false);
    }
  });

  it('uses identical keys for equivalent units and a new key when any target changes', () => {
    const set = {
      ...empty,
      durationSeconds: '60',
      distanceMeters: '250,5',
      restSeconds: '0',
      targetRpe: '7,5',
      targetRir: '0',
    };
    let sequence = 0;
    const key = () => String(++sequence);
    const first = resolveMultiWorkoutCreationAttempt(workout(set), null, key);
    const retry = resolveMultiWorkoutCreationAttempt(
      workout({ ...set, distanceMeters: '250.50', targetRpe: '7.5' }),
      first,
      key,
    );
    expect(retry).toBe(first);
    for (const field of [
      'durationSeconds',
      'distanceMeters',
      'restSeconds',
      'targetRpe',
      'targetRir',
    ]) {
      expect(
        resolveMultiWorkoutCreationAttempt(workout({ ...set, [field]: '5' }), first, key).key,
      ).not.toBe(first.key);
    }
  });
});
