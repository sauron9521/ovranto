import { describe, expect, it, vi } from 'vitest';
import {
  writeProgramLifecycle,
  type LifecycleIntent,
} from '../src/features/training-programs/lib/write-program-lifecycle';
import {
  loadTrainerPublishedVersion,
  loadTrainerVersionHistory,
} from '../src/shared/api/trainer-program-versions';
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const programId = uuid(1),
  versionId = uuid(2),
  dayId = uuid(3),
  exerciseId = uuid(4);
const published = {
  id: versionId,
  programId,
  version: 1,
  title: 'Plan',
  description: null,
  durationWeeks: 2,
  status: 'PUBLISHED',
  publishedAt: '2026-12-01T10:00:00Z',
  workouts: [
    {
      id: dayId,
      versionId,
      weekNumber: 1,
      dayNumber: 1,
      title: 'Day',
      notes: null,
      exercises: [
        {
          id: exerciseId,
          workoutId: dayId,
          exerciseId: uuid(5),
          exerciseNameSnapshot: 'Bench',
          sortOrder: 1,
          notes: null,
          sets: [
            {
              id: uuid(6),
              programExerciseId: exerciseId,
              setNumber: 1,
              setType: 'WORKING',
              notes: null,
              plannedReps: 8,
              plannedWeightKg: '60',
              plannedDurationSeconds: null,
              plannedDistanceMeters: null,
              restSeconds: 60,
              targetRpe: null,
              targetRir: 2,
            },
          ],
        },
      ],
    },
  ],
};
const next = {
  ...published,
  id: uuid(7),
  version: 2,
  status: 'DRAFT',
  publishedAt: null,
  workouts: [{ ...published.workouts[0]!, versionId: uuid(7) }],
};
const intent: LifecycleIntent = {
  kind: 'publish',
  programId,
  versionId,
  version: 1,
  expectedRevision: 'a'.repeat(64),
};
const cookie = '__Host-session=opaque',
  origin = 'https://trainer-api.internal.test';

describe('version lifecycle', () => {
  it('publishes the exact selected version in one POST', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(published));
    expect(await writeProgramLifecycle(intent, send)).toEqual({
      kind: 'saved',
      versionId,
      version: 1,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/training-programs/' + programId + '/versions/' + versionId + '/publish-reviewed',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ expectedRevision: 'a'.repeat(64) }),
      }),
    );
  });
  it('accepts only a distinct next draft from the expected version sequence', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(next, { status: 201 }));
    expect(await writeProgramLifecycle({ ...intent, kind: 'next_draft' }, send)).toEqual({
      kind: 'saved',
      versionId: next.id,
      version: 2,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/training-programs/' + programId + '/versions/drafts',
      expect.objectContaining({ method: 'POST' }),
    );
  });
  it.each([
    [401, 'unauthenticated'],
    [403, 'unavailable'],
    [404, 'unavailable'],
    [409, 'conflict'],
    [400, 'invalid'],
    [422, 'invalid'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('classifies HTTP %s without retry', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    expect(await writeProgramLifecycle(intent, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([
    { id: uuid(9) },
    { programId: uuid(9) },
    { status: 'DRAFT' },
    { version: 2 },
    { publishedAt: null },
    { workouts: [] },
  ])('treats an unconfirmed publish as uncertain: %j', async (changes) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ...published, ...changes }));
    expect(await writeProgramLifecycle(intent, send)).toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('rejects noncanonical publish and clone receipts and published reads without replay', async () => {
    function withDuplicateSet(value: typeof published | typeof next) {
      const day = value.workouts[0]!;
      const exercise = day.exercises[0]!;
      return {
        ...value,
        workouts: [
          day,
          {
            ...day,
            id: uuid(10),
            dayNumber: 2,
            exercises: [
              {
                ...exercise,
                id: uuid(11),
                workoutId: uuid(10),
                sets: [{ ...exercise.sets[0]!, programExerciseId: uuid(11) }],
              },
            ],
          },
        ],
      };
    }
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(withDuplicateSet(published)))
      .mockResolvedValueOnce(Response.json(withDuplicateSet(next), { status: 201 }))
      .mockResolvedValueOnce(Response.json(withDuplicateSet(published)));
    expect(await writeProgramLifecycle(intent, send)).toEqual({ kind: 'uncertain' });
    expect(await writeProgramLifecycle({ ...intent, kind: 'next_draft' }, send)).toEqual({
      kind: 'uncertain',
    });
    expect(await loadTrainerPublishedVersion(cookie, programId, versionId, origin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it('does not retry a transport error or a concurrently advanced clone', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('lost'))
      .mockResolvedValueOnce(Response.json({ ...next, version: 3 }, { status: 201 }));
    expect(await writeProgramLifecycle(intent, send)).toEqual({ kind: 'uncertain' });
    expect(await writeProgramLifecycle({ ...intent, kind: 'next_draft' }, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('rejects missing or malformed revision without network fallback', async () => {
    const send = vi.fn<typeof fetch>();
    for (const expectedRevision of ['', 'invalid', 'A'.repeat(64)])
      expect(
        await writeProgramLifecycle({ ...intent, kind: 'publish', expectedRevision }, send),
      ).toEqual({ kind: 'invalid' });
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects invalid IDs before sending', async () => {
    const send = vi.fn<typeof fetch>();
    expect(await writeProgramLifecycle({ ...intent, programId: 'bad' }, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).not.toHaveBeenCalled();
  });
});
describe('published version reads', () => {
  it('loads bounded owner-scoped history and validates cursor and state', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      ...published,
      id: uuid(100 + i),
      version: 40 - i,
    }));
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: rows, nextBeforeVersion: 21 }))
      .mockResolvedValueOnce(
        Response.json({ data: [{ ...published, status: 'DRAFT' }], nextBeforeVersion: null }),
      );
    const result = await loadTrainerVersionHistory(cookie, programId, undefined, origin, send);
    expect(result.kind).toBe('ready');
    if (result.kind === 'ready') expect(result.nextBeforeVersion).toBe(21);
    const request = new Request(send.mock.calls[0]![0]);
    expect(new URL(request.url).searchParams.get('limit')).toBe('20');
    expect(request.headers.get('cookie')).toBe(cookie);
    expect(await loadTrainerVersionHistory(cookie, programId, 21, origin, send)).toEqual({
      kind: 'unavailable',
    });
  });
  it.each([
    { data: [published, published], nextBeforeVersion: null },
    { data: [published], nextBeforeVersion: 1 },
    { data: [{ ...published, programId: uuid(9) }], nextBeforeVersion: null },
  ])('rejects malformed history', async (payload) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload));
    expect(await loadTrainerVersionHistory(cookie, programId, undefined, origin, send)).toEqual({
      kind: 'unavailable',
    });
  });
  it('loads immutable detail, never exposes a draft in published route', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(published))
      .mockResolvedValueOnce(Response.json(next))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(
      (await loadTrainerPublishedVersion(cookie, programId, versionId, origin, send)).kind,
    ).toBe('ready');
    expect(await loadTrainerPublishedVersion(cookie, programId, next.id, origin, send)).toEqual({
      kind: 'not_found',
    });
    expect(await loadTrainerPublishedVersion(cookie, programId, versionId, origin, send)).toEqual({
      kind: 'forbidden',
    });
    expect(send).toHaveBeenCalledTimes(3);
  });
});
