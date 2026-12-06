import { isChangedPermutation, moveToIndex } from './draft-order';
import type { operations } from '@ovranto/api-client';
import { isProgramUuid, type DraftDay } from '@/shared/lib/program-draft-schedule';
import {
  fieldsForSet,
  setNumberFields,
  validateSet,
  type SetValues,
} from '@/shared/lib/program-draft-set';
import {
  draftWorkoutsPath,
  requestDraftSchedule,
  type DraftScheduleWriteResult,
  type DraftWriteScope,
} from './request-draft-schedule';

type ReorderBody =
  operations['TrainingProgramSetsController_reorderSets_v1']['requestBody']['content']['application/json'];
export type DraftSetWrite =
  | { kind: 'add'; exerciseId: string; values: SetValues }
  | { kind: 'edit'; exerciseId: string; setId: string; values: SetValues }
  | { kind: 'remove'; exerciseId: string; setId: string }
  | { kind: 'move'; exerciseId: string; setId: string; direction: -1 | 1 }
  | { kind: 'reorder'; exerciseId: string; setIds: string[] };

function matches(actual: SetValues, expected: SetValues) {
  return (
    actual.setType === expected.setType &&
    actual.notes === expected.notes &&
    setNumberFields.every((field) => actual[field] === expected[field])
  );
}

export async function writeTrainerDraftSet(
  scope: DraftWriteScope,
  day: DraftDay,
  write: DraftSetWrite,
  send: typeof fetch = fetch,
): Promise<DraftScheduleWriteResult> {
  if (![scope.programId, scope.id, day.id, write.exerciseId].every(isProgramUuid))
    return { kind: 'invalid' };
  const exercise = day.exercises.find((row) => row.id === write.exerciseId);
  if (!exercise) return { kind: 'invalid' };
  const path = draftWorkoutsPath(scope) + '/' + day.id + '/exercises/' + exercise.id + '/sets';
  const index =
    write.kind === 'add' || write.kind === 'reorder'
      ? -1
      : exercise.sets.findIndex((set) => set.id === write.setId);
  if (
    write.kind !== 'add' &&
    write.kind !== 'reorder' &&
    (!isProgramUuid(write.setId) || index < 0)
  )
    return { kind: 'invalid' };
  const before = exercise.sets.map((set) => set.id);
  let order: string[] | undefined;
  let result;
  if (write.kind === 'add' || write.kind === 'edit') {
    const values = validateSet(fieldsForSet(write.values));
    if (!values || !matches(values, write.values)) return { kind: 'invalid' };
    result = await requestDraftSchedule(
      scope,
      write.kind === 'add' ? path : path + '/' + write.setId,
      write.kind === 'add' ? 'POST' : 'PATCH',
      values,
      send,
    );
  } else if (write.kind === 'remove') {
    result = await requestDraftSchedule(scope, path + '/' + write.setId, 'DELETE', undefined, send);
  } else {
    const proposed =
      write.kind === 'reorder'
        ? write.setIds
        : moveToIndex(before, write.setId, index + write.direction);
    if (!proposed || !proposed.every(isProgramUuid) || !isChangedPermutation(before, proposed))
      return { kind: 'invalid' };
    order = proposed;
    const body: ReorderBody = { setIds: order };
    result = await requestDraftSchedule(scope, path + '/reorder', 'PATCH', body, send);
    if (result.kind === 'invalid') return { kind: 'conflict' };
  }
  if (result.kind !== 'ready') return result;
  const sets = result.schedule.days
    .find((row) => row.id === day.id)
    ?.exercises.find((row) => row.id === exercise.id)?.sets;
  if (!sets) return { kind: 'uncertain' };
  let confirmed = false;
  switch (write.kind) {
    case 'add':
      confirmed = sets.some((set) => !before.includes(set.id) && matches(set, write.values));
      break;
    case 'edit':
      confirmed = sets.some((set) => set.id === write.setId && matches(set, write.values));
      break;
    case 'remove':
      confirmed = !sets.some((set) => set.id === write.setId);
      break;
    case 'move':
    case 'reorder':
      confirmed = sets.length === order?.length && order.every((id, i) => sets[i]?.id === id);
  }
  return confirmed
    ? { kind: 'saved', schedule: result.schedule, workoutId: day.id }
    : { kind: 'uncertain' };
}
