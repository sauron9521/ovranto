import { sameSchedule } from '../src/features/training-programs/lib/draft-content-changes';
import { describe, expect, it } from 'vitest';
import { planDraftStructure } from '../src/features/training-programs/lib/draft-structural-plan';
import {
  applyLocalExercise,
  applyLocalSet,
  replaceLocalDay,
} from '../src/features/training-programs/lib/local-draft-structure';
import { fieldsForSet, validateSet } from '../src/shared/lib/program-draft-set';
import type { DraftSchedule, DraftDay } from '../src/shared/lib/program-draft-schedule';
const uuid = (i: number) => '123e4567-e89b-42d3-a456-' + String(i).padStart(12, '0');
const values = validateSet({ ...fieldsForSet(), plannedReps: '8', restSeconds: '0' })!;
const base: DraftSchedule = {
  id: uuid(1),
  programId: uuid(2),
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
          sets: [{ id: uuid(6), setNumber: 1, ...values }],
        },
      ],
    },
  ],
};
const first = base.days[0]!;
const second: DraftDay = {
  id: uuid(7),
  weekNumber: 1,
  dayNumber: 2,
  title: 'Day two',
  notes: null,
  exercises: [],
};
describe('structural draft planning', () => {
  it('creates a dependent day, exercise and set with stable IDs and no redundant updates', () => {
    const day = applyLocalExercise(second, {
      kind: 'add',
      exerciseId: uuid(8),
      exerciseName: 'Squat',
    })!;
    const exerciseId = day.exercises[0]!.id;
    const next = applyLocalSet(day, { kind: 'add', exerciseId, values })!;
    const setId = next.exercises[0]!.sets[0]!.id;
    const edited = applyLocalSet(next, {
      kind: 'edit',
      exerciseId,
      setId,
      values: { ...values, plannedReps: 10 },
    })!;
    const working = replaceLocalDay(base, edited);
    expect(planDraftStructure(base, working)).toEqual({
      kind: 'ready',
      changes: [
        {
          kind: 'create-workout',
          workoutId: second.id,
          values: { title: second.title, weekNumber: 1, dayNumber: 2, notes: null },
        },
        {
          kind: 'create-exercise',
          workoutId: second.id,
          exerciseId,
          values: { exerciseId: uuid(8), notes: null },
        },
        {
          kind: 'create-set',
          workoutId: second.id,
          exerciseId,
          setId,
          values: { ...values, plannedReps: 10 },
        },
      ],
    });
  });
  it('omits reverted new rows and collapses subtree deletions', () => {
    const added = replaceLocalDay(base, second);
    expect(
      planDraftStructure(base, {
        ...added,
        days: added.days.filter((row) => row.id !== second.id),
      }),
    ).toEqual({ kind: 'ready', changes: [] });
    expect(planDraftStructure(base, { ...base, days: [] })).toEqual({
      kind: 'ready',
      changes: [{ kind: 'delete-workout', workoutId: first.id }],
    });
  });
  it('orders dependent moves through free slots and refuses cycles', () => {
    const before = replaceLocalDay(base, second);
    const after = {
      ...before,
      days: [
        { ...first, dayNumber: 2 },
        { ...second, dayNumber: 3 },
      ],
    };
    expect(planDraftStructure(before, after)).toEqual({
      kind: 'ready',
      changes: [
        { kind: 'move-workout', workoutId: second.id, values: { weekNumber: 1, dayNumber: 3 } },
        { kind: 'move-workout', workoutId: first.id, values: { weekNumber: 1, dayNumber: 2 } },
      ],
    });
    expect(
      planDraftStructure(before, {
        ...before,
        days: [
          { ...second, dayNumber: 1 },
          { ...first, dayNumber: 2 },
        ],
      }),
    ).toEqual({ kind: 'occupied' });
  });
  it('deletes before creating in a freed slot', () => {
    expect(
      planDraftStructure(base, { ...base, days: [{ ...second, dayNumber: 1 }] }),
    ).toMatchObject({
      kind: 'ready',
      changes: [
        { kind: 'delete-workout', workoutId: first.id },
        { kind: 'create-workout', workoutId: second.id },
      ],
    });
  });
  it('creates new sets in final order and preserves existing row identity on reorder', () => {
    const exerciseId = first.exercises[0]!.id;
    const added = applyLocalSet(first, {
      kind: 'add',
      exerciseId,
      values: { ...values, plannedReps: 10 },
    })!;
    const addedId = added.exercises[0]!.sets[1]!.id;
    const moved = applyLocalSet(added, {
      kind: 'move',
      exerciseId,
      setId: addedId,
      direction: -1,
    })!;
    expect(planDraftStructure(base, replaceLocalDay(base, moved))).toMatchObject({
      kind: 'ready',
      changes: [
        { kind: 'create-set', setId: addedId },
        { kind: 'reorder-sets', values: { setIds: [addedId, uuid(6)] } },
      ],
    });
    const removed = applyLocalSet(moved, { kind: 'remove', exerciseId, setId: addedId })!;
    expect(planDraftStructure(base, replaceLocalDay(base, removed))).toEqual({
      kind: 'ready',
      changes: [],
    });
  });
  it('never sends a catalog name or allows cross-parent identity reuse', () => {
    const next = applyLocalExercise(second, {
      kind: 'add',
      exerciseId: uuid(8),
      exerciseName: 'Catalog name',
    })!;
    const plan = planDraftStructure(base, replaceLocalDay(base, next));
    expect(plan).toMatchObject({
      kind: 'ready',
      changes: [
        { kind: 'create-workout' },
        { kind: 'create-exercise', values: { exerciseId: uuid(8), notes: null } },
      ],
    });
    expect(JSON.stringify(plan)).not.toContain('Catalog name');
    expect(
      planDraftStructure(base, {
        ...base,
        days: [
          { ...first, exercises: [] },
          { ...second, exercises: first.exercises },
        ],
      }),
    ).toEqual({ kind: 'invalid' });
  });
  it('rejects repeated IDs, occupied slots and more than fifty commands', () => {
    expect(
      planDraftStructure(base, { ...base, days: [first, { ...second, dayNumber: 1 }] }),
    ).toEqual({ kind: 'occupied' });
    expect(
      planDraftStructure(base, { ...base, days: [first, { ...first, dayNumber: 2 }] }),
    ).toEqual({ kind: 'invalid' });
    const many = { ...base, durationWeeks: 8, days: [] };
    expect(
      planDraftStructure(many, {
        ...many,
        days: Array.from({ length: 51 }, (_, i) => ({
          ...second,
          id: uuid(100 + i),
          weekNumber: Math.floor(i / 7) + 1,
          dayNumber: (i % 7) + 1,
        })),
      }),
    ).toEqual({ kind: 'limit' });
  });
  it('confirms the same complete projection despite object key insertion order but not array order or altered values', () => {
    const exerciseId = first.exercises[0]!.id;
    const day = applyLocalSet(first, { kind: 'add', exerciseId, values })!;
    const working = replaceLocalDay(base, day);
    const reorderedKeys = JSON.parse(
      JSON.stringify(working, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).reverse())
          : value,
      ),
    ) as DraftSchedule;
    expect(sameSchedule(working, reorderedKeys)).toBe(true);
    const reversed = replaceLocalDay(
      working,
      applyLocalSet(day, {
        kind: 'move',
        exerciseId,
        setId: day.exercises[0]!.sets[1]!.id,
        direction: -1,
      })!,
    );
    expect(sameSchedule(working, reversed)).toBe(false);
    const changed = replaceLocalDay(
      working,
      applyLocalSet(day, {
        kind: 'edit',
        exerciseId,
        setId: day.exercises[0]!.sets[0]!.id,
        values: { ...values, plannedReps: 9 },
      })!,
    );
    expect(sameSchedule(working, changed)).toBe(false);
  });
});
