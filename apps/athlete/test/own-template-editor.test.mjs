import { describe, it, expect, vi } from 'vitest';
import {
  draftFromSnapshot,
  blankSet,
  validateSet,
  templateContent,
  moveRow,
  ownCatalogExercise,
} from '../src/features/workouts/lib/own-template-editor.ts';
import { writeOwnTemplate } from '../src/features/workouts/api/write-own-template.ts';
import { loadOwnTemplateDestination } from '../src/features/workouts/api/own-template-server.ts';
const uuid = (n) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const id = uuid(1),
  folderId = uuid(2),
  exerciseId = uuid(3),
  actor = uuid(4),
  revision = 'a'.repeat(64),
  next = 'b'.repeat(64);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const folder = { id: folderId, name: 'Own folder', sortOrder: 0, ...times };
const set = {
  id: uuid(5),
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
  notes: 'Pause',
};
const ex = {
  id: uuid(6),
  exerciseId,
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: 'Slow',
  sets: [set],
};
const template = {
  id,
  folderId,
  title: 'Strength',
  notes: null,
  sortOrder: 0,
  ...times,
  exercises: [ex],
};
const base = { revision, template },
  draft = draftFromSnapshot(base),
  edited = { ...draft, title: 'Updated' };
describe('Template editing model', () => {
  it('normalizes decimal commas, preserves zeros and strips server-owned IDs', () => {
    const local = structuredClone(draft);
    local.exercises[0].sets[0].fields.plannedWeightKg = '62,50';
    expect(templateContent(local)).toEqual({
      title: 'Strength',
      notes: null,
      exercises: [
        {
          exerciseId,
          notes: 'Slow',
          sets: [
            {
              setType: 'WORKING',
              plannedReps: 8,
              plannedWeightKg: 62.5,
              plannedDurationSeconds: null,
              plannedDistanceMeters: null,
              restSeconds: 0,
              targetRpe: 8.5,
              targetRir: 0,
              notes: 'Pause',
            },
          ],
        },
      ],
    });
  });
  it.each([
    ['plannedReps', '0'],
    ['plannedWeightKg', '62.501'],
    ['targetRpe', '10.1'],
    ['restSeconds', '-1'],
    ['plannedDistanceMeters', '1e2'],
    ['targetRir', '11'],
  ])('rejects invalid %s', (field, value) =>
    expect(validateSet({ ...blankSet(), [field]: value })).toBeNull(),
  );
  it('enforces all bounded counts and allows incomplete drafts', () => {
    expect(templateContent({ ...draftFromSnapshot(null), title: ' Empty ' })).toEqual({
      title: 'Empty',
      notes: null,
      exercises: [],
    });
    const row = { ...draft.exercises[0], sets: Array(50).fill(draft.exercises[0].sets[0]) };
    expect(templateContent({ ...draft, exercises: Array(4).fill(row) })).not.toBeNull();
    expect(templateContent({ ...draft, exercises: Array(5).fill(row) })).toBeNull();
    expect(
      templateContent({ ...draft, exercises: [{ ...row, sets: Array(51).fill(row.sets[0]) }] }),
    ).toBeNull();
    expect(
      templateContent({ ...draft, exercises: Array(41).fill({ ...row, sets: [] }) }),
    ).toBeNull();
  });
  it('filters catalog to global and both owned custom sources', () => {
    const row = { id: exerciseId, isArchived: false, source: 'GLOBAL', createdById: null };
    expect(ownCatalogExercise(row, actor)).toBe(true);
    for (const source of ['ATHLETE_CUSTOM', 'TRAINER_CUSTOM']) {
      expect(ownCatalogExercise({ ...row, source, createdById: actor }, actor)).toBe(true);
      expect(ownCatalogExercise({ ...row, source, createdById: id }, actor)).toBe(false);
    }
    expect(ownCatalogExercise({ ...row, isArchived: true }, actor)).toBe(false);
    expect(ownCatalogExercise({ ...row, source: 'UNKNOWN' }, actor)).toBe(false);
    const rows = ['a', 'b'];
    expect(moveRow(rows, 0, 1)).toEqual(['b', 'a']);
    expect(rows).toEqual(['a', 'b']);
  });
});
describe('Template writer', () => {
  const saved = {
    revision: next,
    template: {
      ...template,
      title: 'Updated',
      exercises: [{ ...ex, id: uuid(7), sets: [{ ...set, id: uuid(8) }] }],
    },
  };
  it('creates entire draft in one POST', async () => {
    const send = vi.fn().mockResolvedValue(Response.json(saved, { status: 201 }));
    expect(await writeOwnTemplate(edited, folderId, null, send)).toEqual({
      kind: 'saved',
      snapshot: saved,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ ...templateContent(edited), folderId }),
      }),
    );
  });
  it('uses reviewed revision, ignores replaced child IDs, suppresses no-op', async () => {
    const send = vi.fn().mockResolvedValue(Response.json(saved));
    expect(await writeOwnTemplate(edited, folderId, base, send)).toEqual({
      kind: 'saved',
      snapshot: saved,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id,
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ ...templateContent(edited), expectedRevision: revision }),
      }),
    );
    expect(await writeOwnTemplate(draft, folderId, base, send)).toEqual({ kind: 'invalid' });
    expect(await writeOwnTemplate(edited, null, base, send)).toEqual({ kind: 'invalid' });
    expect(
      await writeOwnTemplate(
        edited,
        folderId,
        { ...base, template: { ...template, archivedAt: times.updatedAt } },
        send,
      ),
    ).toEqual({ kind: 'invalid' });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([
    { ...saved, revision },
    { ...saved, template: { ...saved.template, id: uuid(99) } },
    { ...saved, template: { ...saved.template, folderId: null } },
    { ...saved, template: { ...saved.template, title: 'Other' } },
  ])('rejects mismatched confirmation %#', async (response) => {
    expect(
      await writeOwnTemplate(edited, folderId, base, async () => Response.json(response)),
    ).toEqual({ kind: 'uncertain' });
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ])('never retries %i', async (status, kind) => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status }));
    expect(await writeOwnTemplate(edited, folderId, base, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('does not retry lost response', async () => {
    const send = vi.fn().mockRejectedValue(new Error('lost'));
    expect(await writeOwnTemplate(edited, folderId, base, send)).toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe('Creation destination', () => {
  it('requires valid active owned folder and exact identity', async () => {
    const origin = 'https://api.internal.test',
      cookie = 'session=opaque';
    const send = vi.fn().mockImplementation(async () => Response.json(folder));
    expect(await loadOwnTemplateDestination(cookie, null, origin, send)).toEqual({
      kind: 'ready',
      folder: null,
    });
    expect(send).not.toHaveBeenCalled();
    expect(await loadOwnTemplateDestination(cookie, folderId, origin, send)).toEqual({
      kind: 'ready',
      folder,
    });
    expect(send.mock.calls[0][0]).toBe(origin + '/v1/template-folders/' + folderId);
    expect(await loadOwnTemplateDestination(cookie, uuid(99), origin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(
      await loadOwnTemplateDestination(cookie, folderId, origin, async () =>
        Response.json({ ...folder, archivedAt: times.updatedAt }),
      ),
    ).toEqual({ kind: 'not_found' });
    expect(
      await loadOwnTemplateDestination(
        cookie,
        folderId,
        origin,
        async () => new Response(null, { status: 404 }),
      ),
    ).toEqual({ kind: 'not_found' });
  });
});
