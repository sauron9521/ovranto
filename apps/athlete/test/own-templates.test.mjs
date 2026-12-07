import { describe, it, expect, vi } from 'vitest';
import {
  parseOwnQuery,
  ownLibraryHref,
  parseOwnSnapshot,
  canApplyOwn,
  parseOwnPage,
  folderSchema,
} from '../src/features/workouts/lib/own-template.ts';
import {
  loadOwnLibrary,
  loadOwnTemplate,
} from '../src/features/workouts/api/own-template-server.ts';
import { writeOwnFolder } from '../src/features/workouts/api/write-own-folder.ts';
import {
  applyOwnTemplate,
  applicationStorageKey,
  ownApplicationStorageKey,
} from '../src/features/workouts/api/apply-received-template.ts';
const uuid = (n) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const actor = uuid(1),
  id = uuid(2),
  folderId = uuid(3),
  otherId = uuid(4),
  rev = 'a'.repeat(64),
  key = uuid(5);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const folder = { id: folderId, name: 'Strength folder', sortOrder: 0, ...times };
const other = { ...folder, id: otherId, name: 'Other', sortOrder: 1 };
const summary = { id, folderId, title: 'Strength', notes: 'Tempo', sortOrder: 0, ...times };
const set = {
  id: uuid(6),
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: null,
  targetRir: 0,
  notes: null,
};
const exercise = {
  id: uuid(7),
  exerciseId: uuid(8),
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: null,
  sets: [set],
};
const template = { ...summary, exercises: [exercise] };
const snapshot = { revision: rev, template };
const page = (data, take) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
const query = parseOwnQuery({ folderId });
const origin = 'https://api.internal.test',
  cookie = 'session=opaque';
describe('Owned library', () => {
  it('parses scoped query, rejects malformed folder IDs, preserves independent filters', () => {
    expect(parseOwnQuery({ folderId: ['bad'] })).toBeNull();
    expect(parseOwnQuery({ folderId: 'bad' })).toBeNull();
    const q = parseOwnQuery({
      folderId,
      folderStatus: 'archived',
      folderPage: '2',
      status: 'archived',
      page: '3',
    });
    expect(ownLibraryHref(q)).toBe(
      '/workouts/my-templates?folderId=' +
        folderId +
        '&folderStatus=archived&folderPage=2&status=archived&page=3',
    );
  });
  it('accepts incomplete and archived snapshots for review only', () => {
    expect(parseOwnSnapshot(snapshot, id)).toEqual(snapshot);
    expect(canApplyOwn(snapshot)).toBe(true);
    const empty = { ...snapshot, template: { ...template, exercises: [] } };
    expect(parseOwnSnapshot(empty, id)).toEqual(empty);
    expect(canApplyOwn(empty)).toBe(false);
    const noSets = {
      ...snapshot,
      template: { ...template, exercises: [{ ...exercise, sets: [] }] },
    };
    expect(parseOwnSnapshot(noSets, id)).toEqual(noSets);
    expect(canApplyOwn(noSets)).toBe(false);
    expect(
      canApplyOwn({ ...snapshot, template: { ...template, archivedAt: times.updatedAt } }),
    ).toBe(false);
    expect(parseOwnSnapshot(snapshot, otherId)).toBeNull();
    expect(
      parseOwnSnapshot(
        { ...snapshot, template: { ...template, exercises: [{ ...exercise, sortOrder: 1 }] } },
        id,
      ),
    ).toBeNull();
  });
  it('rejects wrong status, duplicate IDs and incomplete pages', () => {
    expect(parseOwnPage(page([folder], 100), 1, 100, 'active', folderSchema)).toMatchObject({
      data: [folder],
    });
    expect(parseOwnPage(page([folder, folder], 100), 1, 100, 'active', folderSchema)).toBeNull();
    expect(parseOwnPage(page([folder], 100), 1, 100, 'archived', folderSchema)).toBeNull();
    expect(parseOwnPage(page([other, folder], 100), 1, 100, 'active', folderSchema)).toBeNull();
    expect(
      parseOwnPage(
        { data: [folder], meta: { total: 2, skip: 0, take: 100, totalPages: 1 } },
        1,
        100,
        'active',
        folderSchema,
      ),
    ).toBeNull();
  });
  it('uses bounded active folders, exact selected folder and scoped template page', async () => {
    const send = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(page([folder], 100)))
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () => Response.json(page([summary], 20)));
    expect(await loadOwnLibrary(cookie, query, origin, send)).toMatchObject({
      kind: 'ready',
      folder,
      folders: { data: [folder] },
      templates: { data: [summary] },
    });
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      origin + '/v1/template-folders?page=1&limit=100&status=active',
      origin + '/v1/template-folders/' + folderId,
      origin + '/v1/workout-templates?page=1&limit=20&status=active&folderId=' + folderId,
    ]);
    for (const [, init] of send.mock.calls)
      expect(init).toMatchObject({
        cache: 'no-store',
        redirect: 'error',
        headers: { cookie, accept: 'application/json' },
      });
  });
  it('rejects foreign folder, malformed scope and partial results', async () => {
    const denied = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(page([folder], 100)))
      .mockImplementationOnce(async () => new Response(null, { status: 404 }));
    expect(await loadOwnLibrary(cookie, query, origin, denied)).toEqual({ kind: 'not_found' });
    expect(denied).toHaveBeenCalledTimes(2);
    const wrong = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(page([folder], 100)))
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () =>
        Response.json(page([{ ...summary, folderId: null }], 20)),
      );
    expect(await loadOwnLibrary(cookie, query, origin, wrong)).toEqual({ kind: 'unavailable' });
    const send = vi.fn();
    expect(await loadOwnLibrary('', query, origin, send)).toEqual({ kind: 'unauthenticated' });
    expect(send).not.toHaveBeenCalled();
  });
  it('loads exact private detail and rejects mismatched response', async () => {
    const send = vi.fn().mockImplementation(async () => Response.json(snapshot));
    expect(await loadOwnTemplate(cookie, id, origin, send)).toEqual({ kind: 'ready', snapshot });
    expect(send.mock.calls[0][0]).toBe(origin + '/v1/workout-templates/' + id);
    expect(await loadOwnTemplate(cookie, otherId, origin, send)).toEqual({ kind: 'unavailable' });
  });
});
describe('Folder writes', () => {
  it('creates trimmed folder name once', async () => {
    const send = vi.fn().mockResolvedValue(Response.json(folder, { status: 201 }));
    expect(await writeOwnFolder({ kind: 'create', name: ' Strength folder ' }, send)).toEqual({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/template-folders',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ name: folder.name }),
      }),
    );
  });
  it('renames and archives exact identity', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...folder, name: 'New name' }))
      .mockResolvedValueOnce(Response.json({ ...folder, archivedAt: times.updatedAt }));
    expect(await writeOwnFolder({ kind: 'rename', id: folderId, name: 'New name' }, send)).toEqual({
      kind: 'saved',
    });
    expect(await writeOwnFolder({ kind: 'archive', id: folderId }, send)).toEqual({
      kind: 'saved',
    });
    expect(send.mock.calls[0][1].method).toBe('PATCH');
    expect(send.mock.calls[1][1].method).toBe('DELETE');
    expect(
      await writeOwnFolder({ kind: 'archive', id: folderId }, async () => Response.json(folder)),
    ).toEqual({ kind: 'uncertain' });
  });
  it('reorders complete expected IDs and confirms compact response', async () => {
    const intent = {
      kind: 'reorder',
      expectedIds: [folderId, otherId],
      folderIds: [otherId, folderId],
    };
    const send = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          { ...other, sortOrder: 0 },
          { ...folder, sortOrder: 1 },
        ],
      }),
    );
    expect(await writeOwnFolder(intent, send)).toEqual({ kind: 'saved' });
    expect(send.mock.calls[0][1].body).toBe(
      JSON.stringify({ expectedIds: intent.expectedIds, folderIds: intent.folderIds }),
    );
    expect(await writeOwnFolder({ ...intent, folderIds: [folderId, folderId] }, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await writeOwnFolder(intent, async () => Response.json({ data: [folder, other] })),
    ).toEqual({ kind: 'uncertain' });
  });
  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [400, 'invalid'],
    [500, 'uncertain'],
  ])('never retries %i', async (status, kind) => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status }));
    expect(await writeOwnFolder({ kind: 'archive', id: folderId }, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe('Own application', () => {
  it('uses isolated idempotency namespace and exact own-template endpoint', async () => {
    expect(ownApplicationStorageKey(actor, id, rev)).not.toBe(
      applicationStorageKey(actor, id, rev),
    );
    const row = {
      id: uuid(9),
      athleteId: actor,
      createdById: actor,
      status: 'PLANNED',
      programAssignmentId: null,
      programWorkoutId: null,
    };
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json(row, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ...row, athleteId: otherId }, { status: 201 }));
    expect(await applyOwnTemplate(actor, id, rev, key, send)).toEqual({
      kind: 'saved',
      id: row.id,
    });
    expect(send.mock.calls[0]).toEqual([
      '/backend/v1/workouts/from-template',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'Idempotency-Key': key }),
        body: JSON.stringify({ templateId: id, expectedRevision: rev }),
      }),
    ]);
    expect(await applyOwnTemplate(actor, id, rev, key, send)).toEqual({ kind: 'uncertain' });
  });
});
