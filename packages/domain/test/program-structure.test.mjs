import assert from 'node:assert/strict';
import { test } from 'node:test';
import { programStructureIssues } from '../src/index.js';

test('reports an empty program', () => {
  assert.deepEqual(programStructureIssues({ durationWeeks: null, workouts: [] }), [
    { code: 'EMPTY_PROGRAM' },
  ]);
});

test('reports all blockers in authoritative order with workout and exercise indexes', () => {
  const version = {
    durationWeeks: 2,
    workouts: [
      { weekNumber: 1, exercises: [] },
      { weekNumber: 3, exercises: [{ sets: [] }, { sets: [{}] }, { sets: [] }] },
      { weekNumber: 2, exercises: [{ sets: [{}] }] },
    ],
  };
  assert.deepEqual(programStructureIssues(version), [
    { code: 'EMPTY_WORKOUT', workoutIndex: 0 },
    { code: 'WORKOUT_OUTSIDE_DURATION', workoutIndex: 1 },
    { code: 'EMPTY_EXERCISE', workoutIndex: 1, exerciseIndex: 0 },
    { code: 'EMPTY_EXERCISE', workoutIndex: 1, exerciseIndex: 2 },
  ]);
});

test('permits sparse weeks, nullable duration and a set without optional targets', () => {
  const workouts = [{ weekNumber: 4, exercises: [{ sets: [{}] }] }];
  assert.deepEqual(programStructureIssues({ durationWeeks: 4, workouts }), []);
  assert.deepEqual(programStructureIssues({ durationWeeks: null, workouts }), []);
});
