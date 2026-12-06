import {
  isProgramUuid,
  type DraftSchedule,
  type DraftDay,
} from '@/shared/lib/program-draft-schedule';
import { fieldsForSet, validateSet, type DraftSet } from '@/shared/lib/program-draft-set';
import {
  collectContentChanges,
  type DraftContentBody,
  maxContentChanges,
} from './draft-content-changes';
import { validateDraftDay } from './write-trainer-draft-day';

type Command = DraftContentBody['changes'][number];
export type DraftPlan =
  { kind: 'ready'; changes: Command[] } | { kind: 'invalid' | 'limit' | 'occupied' };
const newId = (id: string) =>
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);
const slot = (day: DraftDay) => (day.weekNumber - 1) * 7 + day.dayNumber;
function rowIds(schedule: DraftSchedule) {
  return schedule.days.flatMap((day) => [
    day.id,
    ...day.exercises.flatMap((exercise) => [exercise.id, ...exercise.sets.map((set) => set.id)]),
  ]);
}
function setValues(set: DraftSet) {
  return validateSet(fieldsForSet(set));
}

/** Compile the final working tree to bounded commands. No operation log survives
 * an undo; removed subtrees emit only their root deletion. Moves are scheduled
 * against free slots, not against the desired final slots alone. */
export function planDraftStructure(base: DraftSchedule, working: DraftSchedule): DraftPlan {
  if (
    base.id !== working.id ||
    base.programId !== working.programId ||
    base.durationWeeks !== working.durationWeeks
  )
    return { kind: 'invalid' };
  const oldIds = new Set([base.id, base.programId, ...rowIds(base)]);
  const ids = rowIds(working);
  if (
    new Set(ids.map((id) => id.toLowerCase())).size !== ids.length ||
    ids.some(
      (id) =>
        !isProgramUuid(id) ||
        (!oldIds.has(id) && !newId(id)) ||
        id === base.id ||
        id === base.programId,
    )
  )
    return { kind: 'invalid' };
  if (new Set(working.days.map(slot)).size !== working.days.length) return { kind: 'occupied' };
  const changes: Command[] = [];
  const remaining = base.days.filter((day) => working.days.some((row) => row.id === day.id));
  for (const day of base.days)
    if (!remaining.includes(day)) changes.push({ kind: 'delete-workout', workoutId: day.id });
  const occupied = new Map(remaining.map((day) => [slot(day), day.id]));
  const moves = remaining.flatMap((day) => {
    const next = working.days.find((row) => row.id === day.id)!;
    return slot(day) === slot(next) ? [] : [{ day, next }];
  });
  while (moves.length) {
    const index = moves.findIndex(({ next }) => !occupied.has(slot(next)));
    if (index < 0) return { kind: 'occupied' };
    const { day, next } = moves.splice(index, 1)[0]!;
    occupied.delete(slot(day));
    occupied.set(slot(next), day.id);
    changes.push({
      kind: 'move-workout',
      workoutId: day.id,
      values: { weekNumber: next.weekNumber, dayNumber: next.dayNumber },
    });
  }
  for (const day of working.days) {
    const { errors, body } = validateDraftDay(
      {
        title: day.title,
        notes: day.notes ?? '',
        weekNumber: String(day.weekNumber),
        dayNumber: String(day.dayNumber),
      },
      working.durationWeeks ?? 52,
    );
    if (Object.keys(errors).length || body.title !== day.title || body.notes !== day.notes)
      return { kind: 'invalid' };
    const old = remaining.find((row) => row.id === day.id);
    if (!old) {
      if (oldIds.has(day.id) || occupied.has(slot(day))) return { kind: 'invalid' };
      changes.push({ kind: 'create-workout', workoutId: day.id, values: body });
    }
    const oldExercises = old?.exercises ?? [];
    const kept = oldExercises.filter((row) => day.exercises.some((ex) => ex.id === row.id));
    for (const ex of oldExercises)
      if (!kept.includes(ex))
        changes.push({ kind: 'delete-exercise', workoutId: day.id, exerciseId: ex.id });
    const exerciseOrder = kept.map((row) => row.id);
    for (const ex of day.exercises) {
      const original = kept.find((row) => row.id === ex.id);
      if (
        original &&
        (original.exerciseId !== ex.exerciseId ||
          original.exerciseNameSnapshot !== ex.exerciseNameSnapshot)
      )
        return { kind: 'invalid' };
      if (!original) {
        if (oldIds.has(ex.id) || !isProgramUuid(ex.exerciseId) || !ex.exerciseNameSnapshot.trim())
          return { kind: 'invalid' };
        changes.push({
          kind: 'create-exercise',
          workoutId: day.id,
          exerciseId: ex.id,
          values: { exerciseId: ex.exerciseId, notes: ex.notes },
        });
        exerciseOrder.push(ex.id);
      }
      const oldSets = original?.sets ?? [];
      const keptSets = oldSets.filter((row) => ex.sets.some((set) => set.id === row.id));
      for (const set of oldSets)
        if (!keptSets.includes(set))
          changes.push({ kind: 'delete-set', workoutId: day.id, exerciseId: ex.id, setId: set.id });
      const order = keptSets.map((row) => ({ id: row.id, setNumber: row.setNumber }));
      let number = Math.max(0, ...order.map((row) => row.setNumber));
      for (const set of ex.sets) {
        const values = setValues(set);
        if (!values) return { kind: 'invalid' };
        if (!keptSets.some((row) => row.id === set.id)) {
          if (oldIds.has(set.id)) return { kind: 'invalid' };
          changes.push({
            kind: 'create-set',
            workoutId: day.id,
            exerciseId: ex.id,
            setId: set.id,
            values,
          });
          order.push({ id: set.id, setNumber: ++number });
        }
      }
      if (
        order.some((row, i) => row.id !== ex.sets[i]?.id || row.setNumber !== ex.sets[i]?.setNumber)
      ) {
        if (ex.sets.length > 100 || ex.sets.some((set, i) => set.setNumber !== i + 1))
          return { kind: 'invalid' };
        changes.push({
          kind: 'reorder-sets',
          workoutId: day.id,
          exerciseId: ex.id,
          values: { setIds: ex.sets.map((set) => set.id) },
        });
      }
    }
    const desired = day.exercises.map((row) => row.id);
    if (!sameIds(exerciseOrder, desired)) {
      if (desired.length > 100) return { kind: 'invalid' };
      changes.push({
        kind: 'reorder-exercises',
        workoutId: day.id,
        values: { exerciseIds: desired },
      });
    }
  }
  changes.push(...collectContentChanges(base, working));
  const writes = changes.reduce(
    (count, change) =>
      count +
      (change.kind === 'reorder-exercises'
        ? 2 * change.values.exerciseIds.length
        : change.kind === 'reorder-sets'
          ? 2 * change.values.setIds.length
          : 1),
    0,
  );
  if (changes.length > maxContentChanges || writes > 500) return { kind: 'limit' };
  return { kind: 'ready', changes };
}
