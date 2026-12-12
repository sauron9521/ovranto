import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  assignmentPreviewQuery,
  parseAssignmentPreview,
} from '../src/features/training-programs/api/assignment-preview.ts';
import { AssignmentAccessError } from '../src/features/training-programs/api/assigned-workout.ts';

const id = randomUUID(),
  athleteId = randomUUID(),
  versionId = randomUUID(),
  dayId = randomUUID(),
  exerciseId = randomUUID();
const set = {
  id: randomUUID(),
  programExerciseId: exerciseId,
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.50',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
  notes: 'Controlled',
};
const exercise = {
  id: exerciseId,
  workoutId: dayId,
  exerciseNameSnapshot: 'Bench',
  sets: [set],
  notes: 'Pause',
};
const day = {
  id: dayId,
  versionId,
  weekNumber: 1,
  dayNumber: 2,
  title: 'A',
  notes: 'Slow',
  exercises: [exercise],
};
const version = {
  id: versionId,
  version: 2,
  status: 'PUBLISHED',
  title: 'Test',
  description: null,
  workouts: [day],
};
const data = {
  id,
  athleteId,
  versionId,
  version,
  status: 'ACTIVE',
  trainerAthlete: { status: 'ACTIVE', athleteId },
  workouts: [],
};
const read = (patch) => parseAssignmentPreview(athleteId, id, { ...data, ...patch });

test('preserves decimal strings and zero targets, sorts sparse weeks, drops contacts', () => {
  const result = read({
    athlete: { email: 'private@example.test' },
    version: {
      ...version,
      workouts: [{ ...day, id: randomUUID(), weekNumber: 4, exercises: [] }, day],
    },
  });
  expect(result.weeks).toEqual([1, 4]);
  expect(result.version.workouts[0]).toEqual(day);
  expect(result.canPlan).toBe(true);
  expect(result).not.toHaveProperty('athlete');
  expect(assignmentPreviewQuery(athleteId, id).queryKey).not.toEqual(
    assignmentPreviewQuery(randomUUID(), id).queryKey,
  );
});
test.each(['TERMINATED', 'CANCELLED', 'COMPLETED'])('allows review only after %s', (status) => {
  expect(read({ status }).canPlan).toBe(false);
});
test('inactive relationship blocks planning despite active assignment', () => {
  expect(read({ trainerAthlete: { athleteId, status: 'TERMINATED' } }).canPlan).toBe(false);
});
test.each([
  { athleteId: randomUUID() },
  { id: randomUUID() },
  { versionId: randomUUID() },
  { trainerAthlete: { athleteId: randomUUID(), status: 'ACTIVE' } },
  { version: { ...version, status: 'DRAFT' } },
  { version: { ...version, workouts: undefined } },
  { workouts: [{ id: '../../foreign' }] },
  ...[
    { versionId: randomUUID() },
    { exercises: [{ ...exercise, workoutId: randomUUID() }] },
    { exercises: [{ ...exercise, sets: [{ ...set, programExerciseId: randomUUID() }] }] },
  ].map((change) => ({ version: { ...version, workouts: [{ ...day, ...change }] } })),
])('rejects inconsistent or restricted payload %#', (patch) => {
  expect(() => read(patch)).toThrow(AssignmentAccessError);
});
