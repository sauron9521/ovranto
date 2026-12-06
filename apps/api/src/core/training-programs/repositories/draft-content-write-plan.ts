import { BadRequestException } from '@nestjs/common';
import type { ExerciseType, Prisma } from '#prisma/client';
import {
  DraftVersionStateChanged,
  normalizeDraftVersionChanges,
} from '../application/draft-version-update.js';
import { isWorkoutOutsideDuration } from '../domain/duration.policy.js';
import type { SaveTrainingProgramDraftDto } from '../dto/save-training-program-draft.dto.js';
import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';

export type DraftExerciseSnapshots = ReadonlyMap<
  string,
  { id: string; name: string; exerciseType: ExerciseType }
>;
type Write = () => Promise<unknown>;
const maxWrites = 500;
const normalizeNotes = <T extends { notes?: string | null }>(values: T): T =>
  values.notes === undefined ? values : { ...values, notes: values.notes?.trim() || null };

function assertPermutation(ids: string[], current: { id: string }[]) {
  if (
    ids.length !== current.length ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => current.some((row) => row.id === id))
  ) {
    throw new BadRequestException('The order must contain each current row exactly once');
  }
}

/** Validate the ordered command stream against a lightweight copy of the locked tree.
 * No writes occur until the entire plan, ancestry, slots and final duration are valid.
 */
export function planDraftContentWrites(
  tx: Prisma.TransactionClient,
  current: TrainingProgramVersionPayload,
  changes: SaveTrainingProgramDraftDto['changes'],
  snapshots: DraftExerciseSnapshots,
): Write[] {
  const versionId = current.id;
  let duration = current.durationWeeks;
  const days = current.workouts.map((day) => ({
    id: day.id,
    weekNumber: day.weekNumber,
    dayNumber: day.dayNumber,
    exercises: day.exercises.map((exercise) => ({
      id: exercise.id,
      sortOrder: exercise.sortOrder,
      sets: exercise.sets.map((set) => ({ id: set.id, setNumber: set.setNumber })),
    })),
  }));
  const reserved = new Set<string>([versionId, current.programId]);
  for (const day of days) {
    reserved.add(day.id);
    for (const exercise of day.exercises) {
      reserved.add(exercise.id);
      for (const set of exercise.sets) reserved.add(set.id);
    }
  }
  const writes: Write[] = [];
  const targets = new Set<string>();
  function push(write: Write) {
    if (writes.length >= maxWrites)
      throw new BadRequestException('Draft batch exceeds the write budget');
    writes.push(write);
  }
  function once(key: string) {
    if (targets.has(key))
      throw new BadRequestException(
        'A draft target may be changed only once per operation kind per batch',
      );
    targets.add(key);
  }
  function reserve(id: string) {
    if (reserved.has(id)) throw new BadRequestException('New row IDs must be unique in the batch');
    reserved.add(id);
  }
  function assertFree(weekNumber: number, dayNumber: number, except?: string) {
    if (
      days.some(
        (row) => row.id !== except && row.weekNumber === weekNumber && row.dayNumber === dayNumber,
      )
    )
      throw new DraftVersionStateChanged();
  }
  for (const change of changes) {
    if (change.kind === 'metadata') {
      once('metadata');
      if (change.values.durationWeeks !== undefined) duration = change.values.durationWeeks;
      push(() =>
        tx.trainingProgramVersion.update({
          where: { id: versionId },
          data: normalizeDraftVersionChanges(change.values),
        }),
      );
      continue;
    }
    if (change.kind === 'create-workout') {
      const { workoutId, values } = change;
      reserve(workoutId);
      assertFree(values.weekNumber, values.dayNumber);
      days.push({
        id: workoutId,
        weekNumber: values.weekNumber,
        dayNumber: values.dayNumber,
        exercises: [],
      });
      push(() =>
        tx.trainingProgramWorkout.create({
          data: { id: workoutId, versionId, ...normalizeNotes(values) },
        }),
      );
      continue;
    }
    const day = days.find((row) => row.id === change.workoutId);
    if (!day) throw new DraftVersionStateChanged();
    const workoutId = day.id;
    if (change.kind === 'workout') {
      once('workout:' + workoutId);
      push(() =>
        tx.trainingProgramWorkout.update({
          where: { id: workoutId, versionId },
          data: normalizeNotes(change.values),
        }),
      );
      continue;
    }
    if (change.kind === 'move-workout') {
      once('move-workout:' + workoutId);
      assertFree(change.values.weekNumber, change.values.dayNumber, workoutId);
      Object.assign(day, change.values);
      push(() =>
        tx.trainingProgramWorkout.update({
          where: { id: workoutId, versionId },
          data: change.values,
        }),
      );
      continue;
    }
    if (change.kind === 'delete-workout') {
      days.splice(days.indexOf(day), 1);
      push(() => tx.trainingProgramWorkout.delete({ where: { id: workoutId, versionId } }));
      continue;
    }
    if (change.kind === 'create-exercise') {
      const { exerciseId, values } = change;
      reserve(exerciseId);
      const snapshot = snapshots.get(values.exerciseId);
      if (!snapshot) throw new DraftVersionStateChanged();
      const sortOrder = Math.max(-1, ...day.exercises.map((row) => row.sortOrder)) + 1;
      day.exercises.push({ id: exerciseId, sortOrder, sets: [] });
      push(() =>
        tx.trainingProgramExercise.create({
          data: {
            id: exerciseId,
            workoutId,
            exerciseId: snapshot.id,
            exerciseNameSnapshot: snapshot.name,
            exerciseTypeSnapshot: snapshot.exerciseType,
            sortOrder,
            notes: values.notes?.trim() || null,
          },
        }),
      );
      continue;
    }
    if (change.kind === 'reorder-exercises') {
      once('reorder-exercises:' + workoutId);
      const ids = change.values.exerciseIds;
      assertPermutation(ids, day.exercises);
      const offset = Math.max(-1, ...day.exercises.map((row) => row.sortOrder)) + ids.length + 1;
      if (offset + ids.length > 2147483647)
        throw new BadRequestException('Exercise order exceeds supported range');
      for (const [index, id] of ids.entries())
        push(() =>
          tx.trainingProgramExercise.update({
            where: { id, workoutId },
            data: { sortOrder: offset + index },
          }),
        );
      for (const [index, id] of ids.entries()) {
        day.exercises.find((row) => row.id === id)!.sortOrder = index;
        push(() =>
          tx.trainingProgramExercise.update({
            where: { id, workoutId },
            data: { sortOrder: index },
          }),
        );
      }
      continue;
    }
    const exercise = day.exercises.find((row) => row.id === change.exerciseId);
    if (!exercise) throw new DraftVersionStateChanged();
    const exerciseId = exercise.id;
    if (change.kind === 'exercise') {
      once('exercise:' + exerciseId);
      push(() =>
        tx.trainingProgramExercise.update({
          where: { id: exerciseId, workoutId },
          data: normalizeNotes(change.values),
        }),
      );
      continue;
    }
    if (change.kind === 'delete-exercise') {
      day.exercises.splice(day.exercises.indexOf(exercise), 1);
      push(() => tx.trainingProgramExercise.delete({ where: { id: exerciseId, workoutId } }));
      continue;
    }
    if (change.kind === 'create-set') {
      const { setId, values } = change;
      reserve(setId);
      const setNumber = Math.max(0, ...exercise.sets.map((row) => row.setNumber)) + 1;
      exercise.sets.push({ id: setId, setNumber });
      push(() =>
        tx.trainingProgramSet.create({
          data: { id: setId, programExerciseId: exerciseId, setNumber, ...normalizeNotes(values) },
        }),
      );
      continue;
    }
    if (change.kind === 'reorder-sets') {
      once('reorder-sets:' + exerciseId);
      const ids = change.values.setIds;
      assertPermutation(ids, exercise.sets);
      const offset = Math.max(0, ...exercise.sets.map((row) => row.setNumber)) + ids.length + 1;
      if (offset + ids.length > 2147483647)
        throw new BadRequestException('Set order exceeds supported range');
      for (const [index, id] of ids.entries())
        push(() =>
          tx.trainingProgramSet.update({
            where: { id, programExerciseId: exerciseId },
            data: { setNumber: offset + index + 1 },
          }),
        );
      for (const [index, id] of ids.entries()) {
        exercise.sets.find((row) => row.id === id)!.setNumber = index + 1;
        push(() =>
          tx.trainingProgramSet.update({
            where: { id, programExerciseId: exerciseId },
            data: { setNumber: index + 1 },
          }),
        );
      }
      continue;
    }
    const set = exercise.sets.find((row) => row.id === change.setId);
    if (!set) throw new DraftVersionStateChanged();
    if (change.kind === 'delete-set') {
      exercise.sets.splice(exercise.sets.indexOf(set), 1);
      push(() =>
        tx.trainingProgramSet.delete({ where: { id: set.id, programExerciseId: exerciseId } }),
      );
    } else {
      once('set:' + set.id);
      push(() =>
        tx.trainingProgramSet.update({
          where: { id: set.id, programExerciseId: exerciseId },
          data: normalizeNotes(change.values),
        }),
      );
    }
  }
  if (days.some((row) => isWorkoutOutsideDuration(row.weekNumber, duration)))
    throw new BadRequestException('A workout week cannot exceed the program duration');
  return writes;
}
