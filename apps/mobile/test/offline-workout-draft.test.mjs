import { describe, expect, it } from 'vitest';

import {
  canSendReviewedDraft,
  createOfflineWorkoutDraft,
  parseOwnedWorkoutDraft,
  reserveWorkoutDraft,
} from '../src/features/workouts/lib/offline-workout-draft.ts';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const exercise = '33333333-3333-4333-8333-333333333333';
const form = {
  title: 'Локальне тренування',
  exercises: [{ exerciseId: exercise, sets: [{ reps: '8', weightKg: '40' }] }],
};

describe('offline workout draft safety contract', () => {
  it('creates a versioned draft that is readable only by its owner', () => {
    const draft = createOfflineWorkoutDraft(owner, form, 123);
    const serialized = JSON.stringify(draft);

    expect(draft.schemaVersion).toBe(1);
    expect(draft.state).toBe('REQUIRES_REVIEW');
    expect(parseOwnedWorkoutDraft(serialized, owner)).toEqual(draft);
    expect(parseOwnedWorkoutDraft(serialized, other)).toBeNull();
    expect(parseOwnedWorkoutDraft(serialized, '')).toBeNull();
  });

  it('rejects corrupt, unsupported-version and oversized stored data', () => {
    const draft = createOfflineWorkoutDraft(owner, form, 123);
    const unsupported = JSON.stringify({ ...draft, schemaVersion: 2 });
    const badTimestamp = JSON.stringify({ ...draft, savedAt: -1 });
    const badState = JSON.stringify({ ...draft, state: 'READY' });
    const extraField = JSON.stringify({ ...draft, token: 'secret' });

    expect(parseOwnedWorkoutDraft('{corrupt', owner)).toBeNull();
    expect(parseOwnedWorkoutDraft(unsupported, owner)).toBeNull();
    expect(parseOwnedWorkoutDraft(badTimestamp, owner)).toBeNull();
    expect(parseOwnedWorkoutDraft(badState, owner)).toBeNull();
    expect(parseOwnedWorkoutDraft(extraField, owner)).toBeNull();
    expect(parseOwnedWorkoutDraft(' '.repeat(1_000_001), owner)).toBeNull();
  });

  it('validates nested exercise and set limits before storing or restoring', () => {
    const draft = createOfflineWorkoutDraft(owner, form, 123);
    const emptyExercises = {
      ...draft,
      form: { ...form, exercises: [] },
    };
    const invalidReps = {
      ...draft,
      form: {
        ...form,
        exercises: [{ exerciseId: exercise, sets: [{ reps: '0', weightKg: '' }] }],
      },
    };

    expect(parseOwnedWorkoutDraft(JSON.stringify(emptyExercises), owner)).toBeNull();
    expect(parseOwnedWorkoutDraft(JSON.stringify(invalidReps), owner)).toBeNull();
    expect(() => createOfflineWorkoutDraft('not-a-uuid', form, 123)).toThrow();
    expect(() => createOfflineWorkoutDraft(owner, form, -1)).toThrow();
  });

  it('requires the correct account, connectivity and explicit review', () => {
    const draft = createOfflineWorkoutDraft(owner, form, 123);

    expect(canSendReviewedDraft(draft, owner, false, true)).toBe(false);
    expect(canSendReviewedDraft(draft, owner, true, false)).toBe(false);
    expect(canSendReviewedDraft(draft, other, true, true)).toBe(false);
    expect(canSendReviewedDraft(draft, null, true, true)).toBe(false);
    expect(canSendReviewedDraft(draft, owner, true, true)).toBe(true);
  });

  it('rejects a corrupted draft passed directly to the eligibility predicate', () => {
    const draft = createOfflineWorkoutDraft(owner, form, 123);
    const corrupted = { ...draft, state: 'READY' };

    expect(canSendReviewedDraft(corrupted, owner, true, true)).toBe(false);
  });
});

describe('planned metrics draft compatibility', () => {
  const key = 'draft-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  it('reads frozen legacy v1/v2 records and preserves their canonical POST and key', () => {
    const original = {
      ...form,
      exercises: [{ exerciseId: exercise, sets: [{ reps: '8', weightKg: ',5' }] }],
    };
    const legacy = {
      schemaVersion: 1,
      ownerId: owner,
      savedAt: 1,
      state: 'REQUIRES_REVIEW',
      form: original,
    };
    const bodyJson = JSON.stringify({
      title: form.title,
      exercises: [
        {
          exerciseId: exercise,
          sets: [{ setType: 'WORKING', plannedReps: 8, plannedWeightKg: 0.5 }],
        },
      ],
    });
    const pending = { ...legacy, schemaVersion: 2, state: 'SUBMISSION_PENDING', key, bodyJson };
    expect(parseOwnedWorkoutDraft(JSON.stringify(legacy), owner)).toEqual(legacy);
    expect(parseOwnedWorkoutDraft(JSON.stringify(pending), owner)).toEqual(pending);
    expect(reserveWorkoutDraft(createOfflineWorkoutDraft(owner, original, 1), key)).toEqual(
      pending,
    );
  });

  it('rejects a downgraded record, foreign owner or a mismatched frozen extended request', () => {
    const extended = {
      ...form,
      exercises: [
        {
          exerciseId: exercise,
          sets: [{ reps: '8', weightKg: '', targetRir: '0', distanceMeters: '40.5' }],
        },
      ],
    };
    const saved = createOfflineWorkoutDraft(owner, extended, 1);
    const pending = reserveWorkoutDraft(saved, key);
    expect(saved.schemaVersion).toBe(3);
    expect(pending.schemaVersion).toBe(3);
    expect(parseOwnedWorkoutDraft(JSON.stringify(pending), owner)).toEqual(pending);
    expect(parseOwnedWorkoutDraft(JSON.stringify(pending), other)).toBeNull();
    for (const bad of [
      { ...saved, schemaVersion: 1 },
      { ...pending, schemaVersion: 2 },
      { ...pending, bodyJson: pending.bodyJson.replace('40.5', '40.6') },
    ]) {
      expect(parseOwnedWorkoutDraft(JSON.stringify(bad), owner)).toBeNull();
    }
  });
});

it('keeps non-working types in v4 and rejects downgraded and tampered retry bodies', () => {
  const typed = {
    ...form,
    exercises: [
      {
        exerciseId: exercise,
        sets: [
          { setType: 'WARMUP', reps: '5', weightKg: '0' },
          { setType: 'DROP_SET', reps: '8', weightKg: '40' },
          { setType: 'AMRAP', reps: '', weightKg: '', durationSeconds: '30' },
        ],
      },
    ],
  };
  const draft = createOfflineWorkoutDraft(owner, typed);
  const pending = reserveWorkoutDraft(draft, 'draft-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  expect(draft.schemaVersion).toBe(4);
  expect(pending.schemaVersion).toBe(4);
  expect(JSON.parse(pending.bodyJson).exercises[0].sets.map((s) => s.setType)).toEqual([
    'WARMUP',
    'DROP_SET',
    'AMRAP',
  ]);
  for (const record of [draft, pending]) {
    expect(parseOwnedWorkoutDraft(JSON.stringify(record), owner)).toEqual(record);
    expect(
      parseOwnedWorkoutDraft(JSON.stringify({ ...record, schemaVersion: 3 }), owner),
    ).toBeNull();
  }
  expect(
    parseOwnedWorkoutDraft(
      JSON.stringify({ ...pending, bodyJson: pending.bodyJson.replace('WARMUP', 'WORKING') }),
      owner,
    ),
  ).toBeNull();
});
