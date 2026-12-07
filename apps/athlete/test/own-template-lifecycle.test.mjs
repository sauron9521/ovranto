import { describe, it, expect, vi } from 'vitest';
import {
  writeOwnLifecycle,
  writeOwnTemplateOrder,
} from '../src/features/workouts/api/write-own-template-lifecycle.ts';
import {
  loadOwnLifecycle,
  loadOwnTemplateOrder,
} from '../src/features/workouts/api/own-template-server.ts';
const uuid = (n) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const id = uuid(1),
  folderId = uuid(2),
  rev = 'a'.repeat(64),
  next = 'b'.repeat(64);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const summary = { id, folderId, title: 'Strength', notes: null, sortOrder: 0, ...times };
const set = {
  id: uuid(4),
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: null,
  targetRir: 0,
  notes: 'Pause',
};
const ex = {
  id: uuid(5),
  exerciseId: uuid(6),
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: null,
  sets: [set],
};
const template = { ...summary, exercises: [ex] },
  base = { revision: rev, template };
const clone = {
  ...template,
  id: uuid(7),
  folderId: null,
  title: 'Copy',
  exercises: [{ ...ex, id: uuid(8), sets: [{ ...set, id: uuid(9) }] }],
};
const folder = { id: folderId, name: 'Strength folder', sortOrder: 0, ...times };
const other = { ...summary, id: uuid(10), title: 'Second', sortOrder: 1 };
const rows = [summary, other],
  ids = [other.id, id],
  confirmed = [
    { ...other, sortOrder: 0 },
    { ...summary, sortOrder: 1 },
  ];
const origin = 'https://api.internal.test',
  cookie = 'session=opaque';
const page = (data, take = 100) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
describe('Own template lifecycle', () => {
  it('clones exact prescription with fresh identities', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(Response.json({ revision: next, template: clone }, { status: 201 }));
    expect(
      await writeOwnLifecycle(base, { kind: 'clone', title: ' Copy ', folderId: null }, send),
    ).toMatchObject({ kind: 'saved' });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id + '/clone',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ expectedRevision: rev, folderId: null, title: 'Copy' }),
      }),
    );
  });
  it.each([
    { ...clone, id },
    { ...clone, exercises: template.exercises },
    { ...clone, exercises: [{ ...clone.exercises[0], exerciseNameSnapshot: 'Changed' }] },
    { ...clone, exercises: [{ ...clone.exercises[0], exerciseTypeSnapshot: 'CARDIO' }] },
    {
      ...clone,
      exercises: [
        { ...clone.exercises[0], sets: [{ ...clone.exercises[0].sets[0], plannedReps: 9 }] },
      ],
    },
    { ...clone, folderId },
  ])('rejects inconsistent clone %#', async (candidate) => {
    expect(
      await writeOwnLifecycle(base, { kind: 'clone', title: 'Copy', folderId: null }, async () =>
        Response.json({ revision: next, template: candidate }, { status: 201 }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it('moves to root and rejects no-op or changed children', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(
        Response.json({ revision: next, template: { ...template, folderId: null } }),
      );
    expect(await writeOwnLifecycle(base, { kind: 'move', folderId: null }, send)).toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id + '/move',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ expectedRevision: rev, folderId: null }),
      }),
    );
    expect(await writeOwnLifecycle(base, { kind: 'move', folderId }, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await writeOwnLifecycle(base, { kind: 'move', folderId: null }, async () =>
        Response.json({
          revision: next,
          template: { ...template, folderId: null, exercises: clone.exercises },
        }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it('archives using exact revision query', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(
        Response.json({ revision: next, template: { ...template, archivedAt: times.updatedAt } }),
      );
    expect(await writeOwnLifecycle(base, { kind: 'archive' }, send)).toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id + '?expectedRevision=' + rev,
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(send.mock.calls[0][1].body).toBeUndefined();
    expect(
      await writeOwnLifecycle(base, { kind: 'archive' }, async () =>
        Response.json({ revision: next, template }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it('rejects archived source and unchanged revision', async () => {
    const send = vi.fn();
    expect(
      await writeOwnLifecycle(
        { ...base, template: { ...template, archivedAt: times.updatedAt } },
        { kind: 'clone', folderId: null, title: 'Copy' },
        send,
      ),
    ).toEqual({ kind: 'invalid' });
    expect(send).not.toHaveBeenCalled();
    expect(
      await writeOwnLifecycle(base, { kind: 'move', folderId: null }, async () =>
        Response.json({ revision: rev, template: { ...template, folderId: null } }),
      ),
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
  ])('does not retry %i', async (status, kind) => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status }));
    expect(await writeOwnLifecycle(base, { kind: 'archive' }, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe('Complete order', () => {
  it('sends exact permutation and permits concurrent content edits', async () => {
    const data = [{ ...confirmed[0], title: 'Changed' }, confirmed[1]];
    const send = vi.fn().mockResolvedValue(Response.json({ data }));
    expect(await writeOwnTemplateOrder(folderId, rows, ids, send)).toEqual({
      kind: 'saved',
      rows: data,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/reorder',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ folderId, expectedIds: [id, other.id], templateIds: ids }),
      }),
    );
    expect(await writeOwnTemplateOrder(folderId, rows, [id, id], send)).toEqual({
      kind: 'invalid',
    });
    expect(await writeOwnTemplateOrder(folderId, rows, [id, other.id], send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('rejects partial or wrong-scope confirmations', async () => {
    for (const data of [[confirmed[0]], rows, [{ ...confirmed[0], folderId: null }, confirmed[1]]])
      expect(
        await writeOwnTemplateOrder(folderId, rows, ids, async () => Response.json({ data })),
      ).toEqual({ kind: 'uncertain' });
  });
  it('does not retry conflicts or transport errors', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockRejectedValueOnce(new Error('lost'));
    expect(await writeOwnTemplateOrder(folderId, rows, ids, send)).toEqual({ kind: 'conflict' });
    expect(await writeOwnTemplateOrder(folderId, rows, ids, send)).toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
describe('Private server reads', () => {
  it('reads exact active template and all active destinations', async () => {
    const send = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(base))
      .mockImplementationOnce(async () => Response.json(page([folder])));
    expect(await loadOwnLifecycle(cookie, id, origin, send)).toEqual({
      kind: 'ready',
      snapshot: base,
      folders: [folder],
    });
    expect(send.mock.calls.map((call) => call[0])).toEqual([
      origin + '/v1/workout-templates/' + id,
      origin + '/v1/template-folders?page=1&limit=100&status=active',
    ]);
  });
  it('does not load folders for archived source and rejects missing current folder', async () => {
    const archived = vi
      .fn()
      .mockResolvedValue(
        Response.json({ ...base, template: { ...template, archivedAt: times.updatedAt } }),
      );
    expect(await loadOwnLifecycle(cookie, id, origin, archived)).toMatchObject({
      kind: 'ready',
      folders: [],
    });
    expect(archived).toHaveBeenCalledTimes(1);
    const send = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(base))
      .mockImplementationOnce(async () => Response.json(page([])));
    expect(await loadOwnLifecycle(cookie, id, origin, send)).toEqual({ kind: 'unavailable' });
  });
  it('loads 21 rows rather than a partial page and rejects overflow', async () => {
    const all = Array.from({ length: 21 }, (_, i) => ({
      ...summary,
      id: uuid(100 + i),
      sortOrder: i,
    }));
    const send = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () => Response.json(page(all)));
    expect(await loadOwnTemplateOrder(cookie, folderId, origin, send)).toEqual({
      kind: 'ready',
      folder,
      rows: all,
    });
    expect(send.mock.calls[1][0]).toContain('limit=100');
    const overflow = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () =>
        Response.json({
          data: Array.from({ length: 100 }, (_, i) => ({
            ...summary,
            id: uuid(100 + i),
            sortOrder: i,
          })),
          meta: { total: 101, skip: 0, take: 100, totalPages: 2 },
        }),
      );
    expect(await loadOwnTemplateOrder(cookie, folderId, origin, overflow)).toEqual({
      kind: 'unavailable',
    });
  });
  it('rejects foreign or archived destinations before listing', async () => {
    for (const value of [
      new Response(null, { status: 404 }),
      Response.json({ ...folder, archivedAt: times.updatedAt }),
    ]) {
      const send = vi.fn().mockResolvedValue(value);
      expect(await loadOwnTemplateOrder(cookie, folderId, origin, send)).toEqual({
        kind: 'not_found',
      });
      expect(send).toHaveBeenCalledTimes(1);
    }
  });
});
