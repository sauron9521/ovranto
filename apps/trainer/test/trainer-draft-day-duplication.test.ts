import { describe, expect, it, vi } from 'vitest';
import { duplicateTrainerDraftDay } from '../src/features/training-programs/lib/duplicate-trainer-draft-day';
import { parseDraftSchedule } from '../src/shared/lib/program-draft-schedule';
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const programId = uuid(1),
  versionId = uuid(2);
const makeDay = (id: number, dayNumber: number) => ({
  id: uuid(id),
  versionId,
  weekNumber: 1,
  dayNumber,
  title: 'Push',
  notes: 'Day notes',
  exercises: [
    {
      id: uuid(id + 1),
      workoutId: uuid(id),
      exerciseId: uuid(100),
      exerciseNameSnapshot: 'Bench',
      notes: 'Pause',
      sortOrder: 0,
      sets: [
        {
          id: uuid(id + 2),
          programExerciseId: uuid(id + 1),
          setNumber: 1,
          setType: 'WORKING',
          plannedReps: 8,
          plannedWeightKg: '62.5',
          plannedDurationSeconds: null,
          plannedDistanceMeters: null,
          restSeconds: 0,
          targetRpe: '8.5',
          targetRir: 0,
          notes: 'Tempo',
        },
      ],
    },
  ],
});
const source = makeDay(10, 1),
  copy = makeDay(20, 2);
const payload = (workouts: unknown[]) => ({
  id: versionId,
  programId,
  status: 'DRAFT',
  durationWeeks: 1,
  workouts,
});
const schedule = parseDraftSchedule(payload([source]), programId, versionId)!;
const destination = { weekNumber: 1, dayNumber: 2 };
describe('atomic day copy browser contract', () => {
  it('confirms a fresh complete copy from one POST', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(payload([source, copy]), { status: 201 }));
    expect(await duplicateTrainerDraftDay(schedule, source.id, destination, send)).toMatchObject({
      kind: 'saved',
      workoutId: copy.id,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/training-programs/' +
        programId +
        '/versions/' +
        versionId +
        '/workouts/' +
        source.id +
        '/duplicate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(destination),
        credentials: 'same-origin',
        redirect: 'error',
      }),
    );
  });
  it.each([
    payload([source]),
    payload([copy]),
    payload([source, { ...copy, notes: 'changed' }]),
    payload([source, { ...copy, exercises: [] }]),
    payload([
      source,
      { ...copy, exercises: [{ ...copy.exercises[0], id: source.exercises[0]!.id, sets: [] }] },
    ]),
    payload([
      source,
      {
        ...copy,
        exercises: [
          {
            ...copy.exercises[0],
            sets: [{ ...copy.exercises[0]!.sets[0], id: source.exercises[0]!.sets[0]!.id }],
          },
        ],
      },
    ]),
  ])('rejects missing, incomplete or reused tree IDs %#', async (value) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(value, { status: 201 }));
    expect(await duplicateTrainerDraftDay(schedule, source.id, destination, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([
    { weekNumber: 1, dayNumber: 1 },
    { weekNumber: 2, dayNumber: 1 },
    { weekNumber: 1, dayNumber: 8 },
    { weekNumber: 1, dayNumber: 1.5 },
  ])('rejects occupied or invalid slot %j', async (target) => {
    const send = vi.fn<typeof fetch>();
    expect(await duplicateTrainerDraftDay(schedule, source.id, target, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).not.toHaveBeenCalled();
  });
  it('handles conflicts and lost responses without retry', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockRejectedValueOnce(new Error('lost'));
    expect(await duplicateTrainerDraftDay(schedule, source.id, destination, send)).toEqual({
      kind: 'conflict',
    });
    expect(await duplicateTrainerDraftDay(schedule, source.id, destination, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
