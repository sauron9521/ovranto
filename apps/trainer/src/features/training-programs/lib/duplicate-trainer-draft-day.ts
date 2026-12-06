import type { operations } from '@ovranto/api-client';
import {
  isProgramUuid,
  type DraftDay,
  type DraftSchedule,
} from '@/shared/lib/program-draft-schedule';
import { setNumberFields } from '@/shared/lib/program-draft-set';
import {
  draftWorkoutsPath,
  requestDraftSchedule,
  type DraftScheduleWriteResult,
} from './request-draft-schedule';

type Destination =
  operations['TrainingProgramWorkoutsController_duplicateWorkout_v1']['requestBody']['content']['application/json'];

function samePrescription(source: DraftDay, copy: DraftDay): boolean {
  return (
    source.title === copy.title &&
    source.notes === copy.notes &&
    source.exercises.length === copy.exercises.length &&
    source.exercises.every((exercise, index) => {
      const other = copy.exercises[index];
      return (
        other &&
        exercise.exerciseId === other.exerciseId &&
        exercise.exerciseNameSnapshot === other.exerciseNameSnapshot &&
        exercise.notes === other.notes &&
        exercise.sets.length === other.sets.length &&
        exercise.sets.every((set, position) => {
          const next = other.sets[position];
          return (
            next &&
            set.setNumber === next.setNumber &&
            set.setType === next.setType &&
            set.notes === next.notes &&
            setNumberFields.every((field) => set[field] === next[field])
          );
        })
      );
    })
  );
}

function treeIds(day: DraftDay) {
  return [
    day.id,
    ...day.exercises.flatMap((exercise) => [exercise.id, ...exercise.sets.map((set) => set.id)]),
  ].map((id) => id.toLowerCase());
}

export async function duplicateTrainerDraftDay(
  schedule: DraftSchedule,
  sourceId: string,
  destination: Destination,
  send: typeof fetch = fetch,
): Promise<DraftScheduleWriteResult> {
  if (![schedule.programId, schedule.id, sourceId].every(isProgramUuid)) return { kind: 'invalid' };
  const source = schedule.days.find((day) => day.id === sourceId);
  const { weekNumber, dayNumber } = destination;
  if (
    !source ||
    !Number.isInteger(weekNumber) ||
    weekNumber < 1 ||
    weekNumber > (schedule.durationWeeks ?? 52) ||
    !Number.isInteger(dayNumber) ||
    dayNumber < 1 ||
    dayNumber > 7 ||
    schedule.days.some((day) => day.weekNumber === weekNumber && day.dayNumber === dayNumber)
  )
    return { kind: 'invalid' };
  const result = await requestDraftSchedule(
    schedule,
    draftWorkoutsPath(schedule) + '/' + sourceId + '/duplicate',
    'POST',
    { weekNumber, dayNumber },
    send,
  );
  if (result.kind !== 'ready') return result;
  const copy = result.schedule.days.find(
    (day) => day.weekNumber === weekNumber && day.dayNumber === dayNumber,
  );
  const retained = result.schedule.days.find((day) => day.id === sourceId);
  if (!copy || !retained || !samePrescription(source, copy) || !samePrescription(source, retained))
    return { kind: 'uncertain' };
  const existing = new Set(schedule.days.flatMap(treeIds));
  const copied = treeIds(copy);
  if (copied.some((id) => existing.has(id)) || new Set(copied).size !== copied.length)
    return { kind: 'uncertain' };
  return { kind: 'saved', schedule: result.schedule, workoutId: copy.id };
}
