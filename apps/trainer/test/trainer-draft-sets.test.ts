import { describe, expect, it, vi } from 'vitest';
import { fieldsForSet, parseDraftSet, validateSet } from '../src/shared/lib/program-draft-set';
import { parseDraftSchedule } from '../src/shared/lib/program-draft-schedule';
import { writeTrainerDraftSet } from '../src/features/training-programs/lib/write-trainer-draft-set';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-42661417400' + n;
const scope = { programId: uuid(1), id: uuid(2) };
const dayId = uuid(3);
const exerciseId = uuid(4);
const values = validateSet({
  ...fieldsForSet(),
  plannedReps: '8',
  plannedWeightKg: '62,5',
  targetRir: '0',
  targetRpe: '8.5',
  restSeconds: '0',
  notes: ' slow ',
})!;
const first = {
  ...values,
  id: uuid(5),
  programExerciseId: exerciseId,
  setNumber: 1,
  plannedWeightKg: '62.5',
  targetRpe: '8.5',
};
const second = { ...first, id: uuid(6), setNumber: 2 };
const version = (sets: unknown[]) => ({
  ...scope,
  status: 'DRAFT',
  durationWeeks: 1,
  workouts: [
    {
      id: dayId,
      versionId: scope.id,
      weekNumber: 1,
      dayNumber: 1,
      title: 'Day',
      notes: null,
      exercises: [
        {
          id: exerciseId,
          workoutId: dayId,
          exerciseId: uuid(7),
          exerciseNameSnapshot: 'Bench press',
          notes: null,
          sortOrder: 0,
          sets,
        },
      ],
    },
  ],
});
const day = parseDraftSchedule(version([first, second]), scope.programId, scope.id)!.days[0]!;
const path =
  '/backend/v1/training-programs/' +
  scope.programId +
  '/versions/' +
  scope.id +
  '/workouts/' +
  dayId +
  '/exercises/' +
  exerciseId +
  '/sets';

describe('Draft set validation', () => {
  it('accepts decimal comma and explicit zero, preserves null and trims notes', () => {
    expect(values).toMatchObject({
      plannedReps: 8,
      plannedWeightKg: 62.5,
      targetRir: 0,
      targetRpe: 8.5,
      restSeconds: 0,
      notes: 'slow',
      plannedDurationSeconds: null,
    });
    expect(validateSet(fieldsForSet())).toMatchObject({
      setType: 'WORKING',
      plannedReps: null,
      notes: null,
    });
  });

  it.each([
    ['plannedReps', '0'],
    ['plannedReps', '1.5'],
    ['plannedReps', '1001'],
    ['plannedWeightKg', '1.001'],
    ['plannedWeightKg', '1e2'],
    ['plannedWeightKg', '-1'],
    ['plannedDurationSeconds', '604801'],
    ['plannedDistanceMeters', '100000000'],
    ['restSeconds', '86401'],
    ['targetRpe', '0.9'],
    ['targetRpe', '8.55'],
    ['targetRir', '11'],
    ['notes', 'x'.repeat(5001)],
  ])('rejects invalid %s', (field, value) => {
    expect(validateSet({ ...fieldsForSet(), [field]: value })).toBeNull();
  });

  it('validates ownership, decimal representation and set order before projecting', () => {
    expect(parseDraftSet(first, exerciseId)).toMatchObject({
      ...values,
      id: first.id,
      setNumber: 1,
    });
    expect(parseDraftSet({ ...first, programExerciseId: uuid(8) }, exerciseId)).toBeNull();
    expect(parseDraftSet({ ...first, plannedWeightKg: 62.5 }, exerciseId)).toBeNull();
    expect(parseDraftSet({ ...first, targetRpe: undefined }, exerciseId)).toBeNull();
    expect(parseDraftSchedule(version([second, first]), scope.programId, scope.id)).toBeNull();
    expect(
      parseDraftSchedule(version([first, { ...second, id: first.id }]), scope.programId, scope.id),
    ).toBeNull();
  });
});

describe('Draft set writes', () => {
  it('adds only when a matching new canonical set exists', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(version([first, second, { ...first, id: uuid(8), setNumber: 3 }]), {
          status: 201,
        }),
      )
      .mockResolvedValueOnce(Response.json(version([first, second]), { status: 201 }));
    const write = { kind: 'add', exerciseId, values } as const;
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path,
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify(values),
      }),
    );
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
  });

  it('updates and clears optional fields only after canonical confirmation', async () => {
    const edited = { ...values, plannedWeightKg: null, notes: null };
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(version([{ ...first, plannedWeightKg: null, notes: null }, second])),
      )
      .mockResolvedValueOnce(Response.json(version([first, second])));
    const write = { kind: 'edit', exerciseId, setId: first.id, values: edited } as const;
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path + '/' + first.id,
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify(edited) }),
    );
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
  });

  it('reorders using every canonical ID and confirms the resulting order', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          version([
            { ...second, setNumber: 1 },
            { ...first, setNumber: 2 },
          ]),
        ),
      )
      .mockResolvedValueOnce(Response.json(version([first, second])))
      .mockResolvedValueOnce(new Response(null, { status: 400 }));
    const write = { kind: 'move', exerciseId, setId: second.id, direction: -1 } as const;
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path + '/reorder',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ setIds: [second.id, first.id] }),
      }),
    );
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toEqual({
      kind: 'conflict',
    });
  });

  it('deletes only the selected set, rejects foreign IDs and never retries transport errors', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(version([second])))
      .mockRejectedValueOnce(new TypeError('offline'));
    const write = { kind: 'remove', exerciseId, setId: first.id } as const;
    await expect(
      writeTrainerDraftSet(scope, day, { ...write, setId: uuid(9) }, send),
    ).resolves.toEqual({ kind: 'invalid' });
    expect(send).not.toHaveBeenCalled();
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path + '/' + first.id,
      expect.objectContaining({ method: 'DELETE' }),
    );
    await expect(writeTrainerDraftSet(scope, day, write, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'unavailable'],
    [404, 'unavailable'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('handles %s without retries', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    await expect(
      writeTrainerDraftSet(scope, day, { kind: 'add', exerciseId, values }, send),
    ).resolves.toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('confirms a full set permutation via one PATCH and rejects partial order locally', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        version([
          { ...second, setNumber: 1 },
          { ...first, setNumber: 2 },
        ]),
      ),
    );
    expect(
      await writeTrainerDraftSet(
        scope,
        day,
        { kind: 'reorder', exerciseId, setIds: [first.id] },
        send,
      ),
    ).toEqual({ kind: 'invalid' });
    expect(
      await writeTrainerDraftSet(
        scope,
        day,
        { kind: 'reorder', exerciseId, setIds: [second.id, first.id] },
        send,
      ),
    ).toMatchObject({ kind: 'saved' });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      path + '/reorder',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ setIds: [second.id, first.id] }),
      }),
    );
  });
});
