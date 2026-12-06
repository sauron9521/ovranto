// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearTrainerDraftRecovery } from '../src/shared/lib/draft-recovery-storage';
import {
  encodeRecovery,
  parseRecovery,
  recoveryKey,
  recoveryMaxAge,
  recoveryMaxSize,
  reviewRecovery,
  updateRecovery,
  type DraftRecovery,
} from '../src/features/training-programs/lib/draft-recovery';
import type { DraftSchedule } from '../src/shared/lib/program-draft-schedule';
import { fieldsForSet, validateSet } from '../src/shared/lib/program-draft-set';
const uuid = (i: number) => '123e4567-e89b-42d3-a456-' + String(i).padStart(12, '0');
const scope = { trainerId: uuid(9), programId: uuid(1), versionId: uuid(2) };
const base: DraftSchedule = {
  id: scope.versionId,
  programId: scope.programId,
  durationWeeks: 2,
  days: [
    {
      id: uuid(3),
      weekNumber: 1,
      dayNumber: 1,
      title: 'Day one',
      notes: null,
      exercises: [
        {
          id: uuid(4),
          exerciseId: uuid(5),
          exerciseNameSnapshot: 'Bench press',
          notes: null,
          sets: [
            {
              id: uuid(6),
              setNumber: 1,
              ...validateSet({
                ...fieldsForSet(),
                plannedReps: '8',
                plannedWeightKg: '62.5',
                targetRir: '0',
              })!,
            },
          ],
        },
      ],
    },
  ],
};
const working = { ...base, days: [{ ...base.days[0]!, title: 'Local day' }] };
const savedAt = Date.now();
const record: DraftRecovery = {
  schema: 1,
  scope,
  savedAt,
  revision: 'a'.repeat(64),
  title: 'Strength',
  base,
  working,
};
const fresh = (schedule: DraftSchedule, title = 'Strength') => ({
  schedule,
  title,
  revision: 'b'.repeat(64),
});
describe('draft recovery safety', () => {
  beforeEach(() => localStorage.clear());
  it('round-trips the full scoped projection including numeric decimals and zero', () => {
    const raw = encodeRecovery(record)!;
    expect(parseRecovery(raw, scope, savedAt)).toEqual(record);
  });
  it('rejects expired, future, oversized, corrupt and cross-account/version copies', () => {
    const raw = encodeRecovery(record)!;
    expect(parseRecovery(raw, scope, savedAt + recoveryMaxAge + 1)).toBeNull();
    expect(parseRecovery(raw, scope, savedAt - 1)).toBeNull();
    expect(parseRecovery(raw, { ...scope, trainerId: uuid(10) }, savedAt)).toBeNull();
    expect(parseRecovery(raw, { ...scope, versionId: uuid(10) }, savedAt)).toBeNull();
    expect(parseRecovery('x'.repeat(recoveryMaxSize + 1), scope)).toBeNull();
    expect(parseRecovery('{bad', scope)).toBeNull();
    expect(
      parseRecovery(
        JSON.stringify({
          ...record,
          working: { ...working, days: [{ ...working.days[0]!, exercises: null }] },
        }),
        scope,
      ),
    ).toBeNull();
  });
  it('rejects a corrupted target, extra fields or a no-op backup', () => {
    expect(encodeRecovery({ ...record, working: { ...working, programId: uuid(99) } })).toBeNull();
    expect(
      encodeRecovery({
        ...record,
        working: { ...working, days: [{ ...working.days[0]!, extra: 'unknown' }] },
      } as unknown as DraftRecovery),
    ).toBeNull();
    expect(encodeRecovery({ ...record, working: base })).toBeNull();
  });
  it('restores unchanged baseline and recognizes a response lost after successful save', () => {
    expect(reviewRecovery(record, fresh(base))).toEqual({ kind: 'restorable', working });
    expect(reviewRecovery(record, fresh(working))).toEqual({ kind: 'already_saved' });
  });
  it('rebases independent field changes and retains newer server metadata and set values', () => {
    const current = {
      ...base,
      days: [
        {
          ...base.days[0]!,
          notes: 'Server note',
          exercises: [
            {
              ...base.days[0]!.exercises[0]!,
              sets: [{ ...base.days[0]!.exercises[0]!.sets[0]!, plannedReps: 10 }],
            },
          ],
        },
      ],
    };
    expect(reviewRecovery(record, fresh(current, 'New server title'))).toEqual({
      kind: 'merged',
      working: { ...current, days: [{ ...current.days[0]!, title: 'Local day' }] },
    });
  });
  it('does not overwrite overlapping fields or missing ancestry', () => {
    expect(
      reviewRecovery(
        record,
        fresh({ ...base, days: [{ ...base.days[0]!, title: 'Other title' }] }),
      ),
    ).toEqual({ kind: 'conflict' });
    expect(reviewRecovery(record, fresh({ ...base, days: [] }))).toEqual({ kind: 'conflict' });
  });
  it('permits structural restore only against unchanged baseline, never replays divergent structure', () => {
    const deletion = { ...record, working: { ...base, days: [] } };
    expect(reviewRecovery(deletion, { ...fresh(base), revision: record.revision! })).toEqual({
      kind: 'restorable',
      working: deletion.working,
    });
    expect(
      reviewRecovery(
        deletion,
        fresh({ ...base, days: [{ ...base.days[0]!, notes: 'Server note' }] }),
      ),
    ).toEqual({ kind: 'conflict' });
  });
  it('does not overwrite another tab copy and clears only recovery-prefixed keys on sign-out', () => {
    const key = recoveryKey(scope);
    const raw = encodeRecovery(record)!;
    expect(updateRecovery(localStorage, key, null, raw)).toBe(true);
    expect(updateRecovery(localStorage, key, null, 'other')).toBe(false);
    expect(updateRecovery(localStorage, key, null, null)).toBe(false);
    expect(localStorage.getItem(key)).toBe(raw);
    localStorage.setItem('theme', 'dark');
    localStorage.setItem(recoveryKey({ ...scope, trainerId: uuid(10) }), 'other');
    clearTrainerDraftRecovery(localStorage);
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem('theme')).toBe('dark');
  });
});
