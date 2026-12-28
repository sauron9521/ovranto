import { describe, expect, it, vi } from 'vitest';

import {
  writeTrainerDraftDay,
  validateDraftDay,
} from '../src/features/training-programs/lib/write-trainer-draft-day';
import { loadTrainerDraftSchedule } from '../src/shared/api/trainer-draft-schedule';
import { parseDraftSchedule } from '../src/shared/lib/program-draft-schedule';

const programId = '123e4567-e89b-42d3-a456-426614174000';
const versionId = '123e4567-e89b-42d3-a456-426614174001';
const workoutId = '123e4567-e89b-42d3-a456-426614174002';
const body = { title: 'Lower body', weekNumber: 2, dayNumber: 1, notes: null };
const exercise = {
  id: '123e4567-e89b-42d3-a456-426614174004',
  workoutId,
  exerciseId: '123e4567-e89b-42d3-a456-426614174005',
  exerciseNameSnapshot: 'Bench press',
  sortOrder: 0,
  notes: null,
  sets: [
    {
      id: '123e4567-e89b-42d3-a456-426614174006',
      programExerciseId: '123e4567-e89b-42d3-a456-426614174004',
      setNumber: 1,
      setType: 'WORKING',
      plannedReps: 8,
      plannedWeightKg: '60.5',
      plannedDurationSeconds: null,
      plannedDistanceMeters: null,
      restSeconds: 90,
      targetRpe: '8.5',
      targetRir: 2,
      notes: null,
    },
  ],
};
const row = { ...body, id: workoutId, versionId, exercises: [exercise] };
const version = { id: versionId, programId, status: 'DRAFT', durationWeeks: 2, workouts: [row] };
const scope = { programId, id: versionId };
const secondDayId = '123e4567-e89b-42d3-a456-426614174003';
const secondExerciseId = '123e4567-e89b-42d3-a456-426614174007';
const secondSetId = '123e4567-e89b-42d3-a456-426614174008';

function secondDay(id = secondExerciseId, setId = secondSetId) {
  return {
    ...row,
    id: secondDayId,
    weekNumber: 1,
    exercises: [
      {
        ...exercise,
        id,
        workoutId: secondDayId,
        sets: [{ ...exercise.sets[0]!, id: setId, programExerciseId: id }],
      },
    ],
  };
}

describe('Trainer draft days', () => {
  it('checks duration, names and notes, and sends null to clear notes', () => {
    expect(
      validateDraftDay({ title: ' Lower body ', notes: ' ', weekNumber: '2', dayNumber: '1' }, 2),
    ).toEqual({
      errors: {},
      body,
    });
    expect(
      validateDraftDay(
        { title: ' ', notes: 'x'.repeat(5001), weekNumber: '3', dayNumber: '1e0' },
        2,
      ).errors,
    ).toEqual({
      title: true,
      notes: true,
      weekNumber: true,
      dayNumber: true,
    });
  });

  it('projects the current draft, sorts days and projects only exercise summaries', () => {
    const other = {
      ...row,
      id: '123e4567-e89b-42d3-a456-426614174003',
      weekNumber: 1,
      exercises: [],
    };
    const schedule = parseDraftSchedule(
      { ...version, workouts: [row, other] },
      programId,
      versionId,
    );
    expect(schedule?.days.map((day) => day.id)).toEqual([other.id, workoutId]);
    expect(schedule?.days[1]).toEqual({
      ...body,
      id: workoutId,
      exercises: [
        {
          id: exercise.id,
          exerciseId: exercise.exerciseId,
          exerciseNameSnapshot: exercise.exerciseNameSnapshot,
          notes: null,
          sets: [
            {
              id: '123e4567-e89b-42d3-a456-426614174006',
              setNumber: 1,
              setType: 'WORKING',
              plannedReps: 8,
              plannedWeightKg: 60.5,
              plannedDurationSeconds: null,
              plannedDistanceMeters: null,
              restSeconds: 90,
              targetRpe: 8.5,
              targetRir: 2,
              notes: null,
            },
          ],
        },
      ],
    });
    expect(
      parseDraftSchedule({ ...version, status: 'PUBLISHED' }, programId, versionId),
    ).toBeNull();
    expect(
      parseDraftSchedule(
        { ...version, workouts: [{ ...row, versionId: programId }] },
        programId,
        versionId,
      ),
    ).toBeNull();
    expect(
      parseDraftSchedule(
        { ...version, workouts: [row, { ...other, weekNumber: 2 }] },
        programId,
        versionId,
      ),
    ).toBeNull();
  });

  it('allows repeated catalog exercises with distinct schedule row identities', () => {
    const schedule = parseDraftSchedule(
      { ...version, workouts: [row, secondDay()] },
      programId,
      versionId,
    );
    expect(schedule?.days.map((day) => day.exercises[0]?.exerciseId)).toEqual([
      exercise.exerciseId,
      exercise.exerciseId,
    ]);
    expect(schedule?.days.map((day) => day.exercises[0]?.id)).toEqual([
      secondExerciseId,
      exercise.id,
    ]);
  });

  it.each([
    ['duplicate exercise row', exercise.id, secondSetId],
    ['case-variant exercise row', exercise.id.toUpperCase(), secondSetId],
    ['duplicate set row', secondExerciseId, exercise.sets[0]!.id],
    ['case-variant set row', secondExerciseId, exercise.sets[0]!.id.toUpperCase()],
    ['exercise colliding with workout', workoutId, secondSetId],
    ['set colliding with exercise', secondExerciseId, secondExerciseId],
    ['exercise colliding with version', versionId, secondSetId],
    ['set colliding with program', secondExerciseId, programId.toUpperCase()],
  ])('rejects %s across the complete version', (_label, id, setId) => {
    for (const workouts of [
      [row, secondDay(id, setId)],
      [secondDay(id, setId), row],
    ]) {
      expect(parseDraftSchedule({ ...version, workouts }, programId, versionId)).toBeNull();
    }
  });

  it('rejects a set identity shared by two exercises in one workout', () => {
    const duplicate = {
      ...exercise,
      id: secondExerciseId,
      sortOrder: 1,
      sets: [{ ...exercise.sets[0]!, programExerciseId: secondExerciseId }],
    };
    expect(
      parseDraftSchedule(
        { ...version, workouts: [{ ...row, exercises: [exercise, duplicate] }] },
        programId,
        versionId,
      ),
    ).toBeNull();
  });

  it('does not expose a noncanonical draft or accept its write receipt', async () => {
    const malformed = { ...version, workouts: [row, secondDay(exercise.id)] };
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(malformed));
    await expect(
      loadTrainerDraftSchedule(
        '__Host-session=opaque',
        programId,
        versionId,
        'https://trainer-api.internal.test',
        send,
      ),
    ).resolves.toEqual({ kind: 'unavailable' });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      writeTrainerDraftDay(scope, { kind: 'edit', workoutId, body }, send),
    ).resolves.toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('loads the draft through cookie-scoped v1 and treats publication as read-only', async () => {
    const origin = 'https://trainer-api.internal.test';
    const cookie = '__Host-session=opaque';
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(version))
      .mockResolvedValueOnce(Response.json({ ...version, status: 'PUBLISHED' }));
    expect((await loadTrainerDraftSchedule(cookie, programId, versionId, origin, send)).kind).toBe(
      'ready',
    );
    const request = new Request(send.mock.calls[0]![0]);
    expect(request.url).toBe(
      origin + '/v1/training-programs/' + programId + '/versions/' + versionId,
    );
    expect(request.headers.get('cookie')).toBe(cookie);
    expect(request.redirect).toBe('error');
    await expect(
      loadTrainerDraftSchedule(cookie, programId, versionId, origin, send),
    ).resolves.toEqual({ kind: 'read_only' });
  });

  it('writes the chosen operation once and confirms the matching result', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(version, { status: 201 }))
      .mockResolvedValueOnce(Response.json(version))
      .mockResolvedValueOnce(Response.json({ ...version, workouts: [] }));
    const url =
      '/backend/v1/training-programs/' + programId + '/versions/' + versionId + '/workouts';
    await expect(
      writeTrainerDraftDay(scope, { kind: 'create', body }, send),
    ).resolves.toMatchObject({ kind: 'saved', workoutId });
    await expect(
      writeTrainerDraftDay(scope, { kind: 'edit', workoutId, body }, send),
    ).resolves.toMatchObject({ kind: 'saved', workoutId });
    await expect(
      writeTrainerDraftDay(scope, { kind: 'delete', workoutId }, send),
    ).resolves.toMatchObject({ kind: 'saved', workoutId: null });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenNthCalledWith(
      1,
      url,
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify(body),
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      url + '/' + workoutId,
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify(body) }),
    );
    expect(send).toHaveBeenNthCalledWith(
      3,
      url + '/' + workoutId,
      expect.objectContaining({ method: 'DELETE', body: undefined }),
    );
  });

  it('returns conflict and unknown outcomes without issuing a second write', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockRejectedValueOnce(new TypeError('response lost'))
      .mockResolvedValueOnce(Response.json({ ...version, workouts: [] }));
    await expect(writeTrainerDraftDay(scope, { kind: 'create', body }, send)).resolves.toEqual({
      kind: 'conflict',
    });
    await expect(writeTrainerDraftDay(scope, { kind: 'create', body }, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    await expect(
      writeTrainerDraftDay(scope, { kind: 'edit', workoutId, body }, send),
    ).resolves.toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(3);
  });
});
