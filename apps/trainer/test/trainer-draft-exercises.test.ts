import { describe, expect, it, vi } from 'vitest';

import { searchTrainerExercises } from '../src/features/training-programs/lib/search-trainer-exercises';
import { writeTrainerDraftExercise } from '../src/features/training-programs/lib/write-trainer-draft-exercise';
import { parseDraftSchedule } from '../src/shared/lib/program-draft-schedule';

const programId = '123e4567-e89b-42d3-a456-426614174000';
const versionId = '123e4567-e89b-42d3-a456-426614174001';
const dayId = '123e4567-e89b-42d3-a456-426614174002';
const first = {
  id: '123e4567-e89b-42d3-a456-426614174003',
  exerciseId: '123e4567-e89b-42d3-a456-426614174004',
  workoutId: dayId,
  exerciseNameSnapshot: 'Bench press',
  sortOrder: 0,
  notes: null,
  sets: [],
};
const second = {
  ...first,
  id: '123e4567-e89b-42d3-a456-426614174005',
  exerciseId: '123e4567-e89b-42d3-a456-426614174006',
  exerciseNameSnapshot: 'Squat',
  sortOrder: 1,
};
const version = (exercises: (Omit<typeof first, 'notes'> & { notes: string | null })[]) => ({
  id: versionId,
  programId,
  status: 'DRAFT',
  durationWeeks: 2,
  workouts: [
    { id: dayId, versionId, weekNumber: 1, dayNumber: 1, title: 'Day', notes: null, exercises },
  ],
});
const scope = { programId, id: versionId };
const path =
  '/backend/v1/training-programs/' +
  programId +
  '/versions/' +
  versionId +
  '/workouts/' +
  dayId +
  '/exercises';
const day = parseDraftSchedule(version([first, second]), programId, versionId)!.days[0]!;

describe('Trainer draft exercise operations', () => {
  it('verifies the requested reorder against the canonical response', async () => {
    const swapped = [second, first].map((row, sortOrder) => ({ ...row, sortOrder }));
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(version(swapped)))
      .mockResolvedValueOnce(Response.json(version([first, second])));
    await expect(
      writeTrainerDraftExercise(scope, day, { kind: 'move', rowId: first.id, direction: 1 }, send),
    ).resolves.toMatchObject({ kind: 'saved', workoutId: dayId });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path + '/reorder',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ exerciseIds: [second.id, first.id] }),
      }),
    );
    await expect(
      writeTrainerDraftExercise(scope, day, { kind: 'move', rowId: first.id, direction: 1 }, send),
    ).resolves.toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('rejects a duplicate add and checks the target days and IDs in responses', async () => {
    const send = vi.fn<typeof fetch>();
    await expect(
      writeTrainerDraftExercise(scope, day, { kind: 'add', exerciseId: first.exerciseId }, send),
    ).resolves.toEqual({ kind: 'invalid' });
    expect(send).not.toHaveBeenCalled();
    const before = parseDraftSchedule(version([first]), programId, versionId)!.days[0]!;
    send.mockResolvedValueOnce(Response.json(version([first, second]), { status: 201 }));
    await expect(
      writeTrainerDraftExercise(
        scope,
        before,
        { kind: 'add', exerciseId: second.exerciseId },
        send,
      ),
    ).resolves.toMatchObject({ kind: 'saved', workoutId: dayId });
    send.mockResolvedValueOnce(Response.json({ ...version([]), workouts: [] }));
    await expect(
      writeTrainerDraftExercise(scope, day, { kind: 'remove', rowId: first.id }, send),
    ).resolves.toEqual({ kind: 'uncertain' });
  });

  it('confirms notes and removal only when the canonical response contains the requested change', async () => {
    const notes = 'Controlled descent';
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(version([{ ...first, notes }, second])))
      .mockResolvedValueOnce(Response.json(version([first, second])))
      .mockResolvedValueOnce(Response.json(version([second])))
      .mockResolvedValueOnce(Response.json(version([first, second])));
    const write = { kind: 'notes', rowId: first.id, notes } as const;
    await expect(writeTrainerDraftExercise(scope, day, write, send)).resolves.toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path + '/' + first.id,
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ notes }) }),
    );
    await expect(writeTrainerDraftExercise(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    const remove = { kind: 'remove', rowId: first.id } as const;
    await expect(writeTrainerDraftExercise(scope, day, remove, send)).resolves.toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      3,
      path + '/' + first.id,
      expect.objectContaining({ method: 'DELETE', body: undefined }),
    );
    await expect(writeTrainerDraftExercise(scope, day, remove, send)).resolves.toEqual({
      kind: 'uncertain',
    });
  });

  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'unavailable'],
    [404, 'unavailable'],
    [409, 'conflict'],
    [422, 'invalid'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('classifies HTTP %s without repeating a mutation', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    await expect(
      writeTrainerDraftExercise(scope, day, { kind: 'notes', rowId: first.id, notes: null }, send),
    ).resolves.toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not retry a transport failure or malformed success response', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(new Response('invalid json', { status: 200 }));
    const write = { kind: 'remove', rowId: first.id } as const;
    await expect(writeTrainerDraftExercise(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    await expect(writeTrainerDraftExercise(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('restricts catalog choices to global and owned, active trainer exercises', async () => {
    const entry = (id: string, source: string, createdById: string | null, isArchived = false) => ({
      id,
      name: source,
      source,
      createdById,
      isArchived,
    });
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        data: [
          entry(first.id, 'GLOBAL', null),
          entry(first.exerciseId, 'TRAINER_CUSTOM', dayId),
          entry(second.id, 'TRAINER_CUSTOM', programId),
          entry(second.exerciseId, 'GLOBAL', null, true),
        ],
        meta: { totalPages: 1, skip: 0, take: 12 },
      }),
    );
    vi.stubGlobal('fetch', send);
    try {
      await expect(
        searchTrainerExercises('squat', 1, programId, new AbortController().signal),
      ).resolves.toEqual({
        items: [
          { id: first.id, name: 'GLOBAL' },
          { id: second.id, name: 'TRAINER_CUSTOM' },
        ],
        pages: 1,
      });
      expect(send).toHaveBeenCalledExactlyOnceWith(
        '/backend/v1/exercises?search=squat&limit=12&page=1',
        expect.objectContaining({ credentials: 'same-origin' }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('rejects a partial or duplicate permutation without a request', async () => {
    const send = vi.fn<typeof fetch>();
    for (const exerciseIds of [[first.id], [first.id, first.id], [first.id, second.id]])
      expect(
        await writeTrainerDraftExercise(scope, day, { kind: 'reorder', exerciseIds }, send),
      ).toEqual({ kind: 'invalid' });
    expect(send).not.toHaveBeenCalled();
  });
});
