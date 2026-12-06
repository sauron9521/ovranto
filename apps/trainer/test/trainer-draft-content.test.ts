import { describe, expect, it, vi } from 'vitest';
import { loadTrainerDraftContent } from '../src/shared/api/trainer-draft-schedule';
import { parseDraftContent } from '../src/shared/lib/program-draft-content';
import {
  applyContentChange,
  collectContentChanges,
  type ContentChange,
} from '../src/features/training-programs/lib/draft-content-changes';
import { writeTrainerDraftContent } from '../src/features/training-programs/lib/write-trainer-draft-content';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const revision = 'a'.repeat(64),
  newRevision = 'b'.repeat(64);
const raw = {
  id: uuid(1),
  programId: uuid(2),
  status: 'DRAFT',
  title: 'Strength',
  durationWeeks: 2,
  workouts: [
    {
      id: uuid(3),
      versionId: uuid(1),
      weekNumber: 1,
      dayNumber: 1,
      title: 'Day one',
      notes: null,
      exercises: [
        {
          id: uuid(4),
          workoutId: uuid(3),
          exerciseId: uuid(5),
          exerciseNameSnapshot: 'Bench press',
          sortOrder: 0,
          notes: null,
          sets: [
            {
              id: uuid(6),
              programExerciseId: uuid(4),
              setNumber: 1,
              setType: 'WORKING',
              plannedReps: 8,
              plannedWeightKg: '62.5',
              plannedDurationSeconds: null,
              plannedDistanceMeters: null,
              restSeconds: 90,
              targetRpe: '8.5',
              targetRir: 2,
              notes: null,
            },
          ],
        },
      ],
    },
  ],
};
const base = parseDraftContent({ revision, version: raw }, raw.programId, raw.id)!.schedule;
const changes: ContentChange[] = [
  { kind: 'workout', workoutId: uuid(3), values: { notes: 'Day note' } },
  { kind: 'exercise', workoutId: uuid(3), exerciseId: uuid(4), values: { notes: 'Exercise note' } },
  {
    kind: 'set',
    workoutId: uuid(3),
    exerciseId: uuid(4),
    setId: uuid(6),
    values: { plannedWeightKg: null, restSeconds: 0, targetRir: 0 },
  },
];
const working = changes.reduce(applyContentChange, base);
const responseVersion = {
  ...raw,
  workouts: [
    {
      ...raw.workouts[0]!,
      notes: 'Day note',
      exercises: [
        {
          ...raw.workouts[0]!.exercises[0]!,
          notes: 'Exercise note',
          sets: [
            {
              ...raw.workouts[0]!.exercises[0]!.sets[0]!,
              plannedWeightKg: null,
              targetRir: 0,
              restSeconds: 0,
            },
          ],
        },
      ],
    },
  ],
};
const ok = () => Response.json({ revision: newRevision, version: responseVersion });

describe('draft content staging and transport', () => {
  it('coalesces edits and omits restored fields without mutating the baseline', () => {
    expect(collectContentChanges(base, working)).toEqual(changes);
    const restored = applyContentChange(working, {
      kind: 'workout',
      workoutId: uuid(3),
      values: { notes: null },
    });
    expect(collectContentChanges(base, restored)).toEqual(changes.slice(1));
    expect(base.days[0]!.notes).toBeNull();
  });
  it('requires a valid revision and scoped draft on server load', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, version: raw }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ revision: 'bad', version: raw }));
    const load = () =>
      loadTrainerDraftContent(
        'test-cookie=value',
        raw.programId,
        raw.id,
        'https://trainer-api.internal.test',
        send,
      );
    expect(await load()).toEqual({
      kind: 'ready',
      value: { revision, schedule: base, title: 'Strength' },
    });
    const request = new Request(send.mock.calls[0]![0]);
    expect(request.url).toContain('/draft-content');
    expect(request.headers.get('cookie')).toBe('test-cookie=value');
    expect(request.redirect).toBe('error');
    expect(await load()).toEqual({ kind: 'read_only' });
    expect(await load()).toEqual({ kind: 'unavailable' });
    expect(
      parseDraftContent(
        { revision, version: { ...raw, programId: uuid(99) } },
        raw.programId,
        raw.id,
      ),
    ).toBeNull();
  });
  it('sends exactly one batch and verifies all canonical values', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ok());
    expect(await writeTrainerDraftContent(base, working, 'Strength', revision, send)).toEqual({
      kind: 'saved',
      revision: newRevision,
      schedule: working,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('/draft-content'),
      expect.objectContaining({
        method: 'PATCH',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify({ expectedRevision: revision, changes }),
      }),
    );
  });
  it('refreshes the revision after structural saves only for a matching baseline', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, version: raw }))
      .mockResolvedValueOnce(ok());
    expect((await writeTrainerDraftContent(base, working, 'Strength', null, send)).kind).toBe(
      'saved',
    );
    expect(send.mock.calls.map((call) => call[1]?.method)).toEqual(['GET', 'PATCH']);
    const stale = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ revision, version: { ...raw, title: 'Other writer' } }),
      );
    expect(await writeTrainerDraftContent(base, working, 'Strength', null, stale)).toEqual({
      kind: 'conflict',
    });
    expect(stale).toHaveBeenCalledTimes(1);
  });
  it.each([409, 429, 400, 401, 403, 503])('handles %i without retry', async (status) => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status }));
    expect((await writeTrainerDraftContent(base, working, 'Strength', revision, send)).kind).toBe(
      (
        {
          409: 'conflict',
          429: 'rate_limited',
          400: 'invalid',
          401: 'unauthenticated',
          403: 'unavailable',
          503: 'uncertain',
        } as Record<number, string>
      )[status],
    );
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('rejects incomplete confirmations and ambiguous results without retry', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision: newRevision, version: raw }))
      .mockResolvedValueOnce(Response.json({ revision, version: responseVersion }))
      .mockRejectedValueOnce(new Error('connection lost'));
    for (let i = 0; i < 3; i++)
      expect(await writeTrainerDraftContent(base, working, 'Strength', revision, send)).toEqual({
        kind: 'uncertain',
      });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it('rejects invalid topology and more than fifty commands before transport', async () => {
    const send = vi.fn<typeof fetch>();
    for (const next of [
      base,
      { ...working, id: uuid(99) },
      { ...working, days: [{ ...working.days[0]!, dayNumber: 8 }] },
    ])
      expect(await writeTrainerDraftContent(base, next, 'Strength', revision, send)).toEqual({
        kind: 'invalid',
      });
    const many = {
      ...base,
      durationWeeks: 8,
      days: Array.from({ length: 51 }, (_, i) => ({
        ...base.days[0]!,
        id: uuid(100 + i),
        weekNumber: Math.floor(i / 7) + 1,
        dayNumber: (i % 7) + 1,
        exercises: [],
      })),
    };
    const changed = { ...many, days: many.days.map((row) => ({ ...row, notes: 'new' })) };
    expect(await writeTrainerDraftContent(many, changed, 'Strength', revision, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).not.toHaveBeenCalled();
  });
});
