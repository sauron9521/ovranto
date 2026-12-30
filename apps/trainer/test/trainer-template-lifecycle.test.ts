import { describe, expect, it, vi } from 'vitest';
import { parseTemplateSnapshot } from '../src/shared/lib/template-editor';
import { loadTrainerTemplateLifecycle } from '../src/shared/api/trainer-template-lifecycle';
import { loadTrainerTemplateLibrary } from '../src/shared/api/trainer-template-library';
import {
  moveTemplateOrder,
  writeTemplateLifecycle,
  writeTemplateOrder,
} from '../src/features/workout-templates/lib/write-template-lifecycle';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const id = uuid(1),
  folderId = uuid(2),
  exerciseId = uuid(3),
  revision = 'a'.repeat(64),
  nextRevision = 'b'.repeat(64);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const summary = { id, folderId, title: 'Strength', notes: 'Tempo', sortOrder: 0, ...times };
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
  notes: null,
};
const ex = {
  id: uuid(5),
  exerciseId,
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: null,
  sets: [set],
};
const template = { ...summary, exercises: [ex] };
const base = parseTemplateSnapshot({ revision, template })!;
const folder = { id: folderId, name: 'Strength folder', sortOrder: 0, ...times };
const other = { ...summary, id: uuid(6), title: 'Cardio', sortOrder: 1 };
const copy = {
  ...template,
  id: uuid(7),
  title: 'Copy',
  folderId: null,
  exercises: [{ ...ex, id: uuid(8), sets: [{ ...set, id: uuid(9) }] }],
};
const page = (data: unknown[], take = 100) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
const origin = 'https://trainer-api.internal.test',
  cookie = '__Host-sid=opaque';
describe('Template lifecycle writer', () => {
  it('clones the reviewed prescription with one request and verifies fresh identities', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ revision: nextRevision, template: copy }, { status: 201 }),
      );
    expect(
      await writeTemplateLifecycle(base, { kind: 'clone', folderId: null, title: ' Copy ' }, send),
    ).toMatchObject({ kind: 'saved', snapshot: { summary: { id: copy.id } } });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id + '/clone',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ expectedRevision: revision, folderId: null, title: 'Copy' }),
      }),
    );
  });
  it.each([
    { ...copy, id },
    { ...copy, exercises: template.exercises },
    { ...copy, exercises: [{ ...copy.exercises[0]!, exerciseNameSnapshot: 'Changed' }] },
    {
      ...copy,
      exercises: [
        { ...copy.exercises[0]!, sets: [{ ...copy.exercises[0]!.sets[0]!, plannedReps: 9 }] },
      ],
    },
    { ...copy, folderId },
  ])('rejects inconsistent clone confirmation %#', async (candidate) => {
    expect(
      await writeTemplateLifecycle(
        base,
        { kind: 'clone', folderId: null, title: 'Copy' },
        async () => Response.json({ revision: nextRevision, template: candidate }, { status: 201 }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it('moves to root without changing prescription identities and suppresses no-op', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ revision: nextRevision, template: { ...template, folderId: null } }),
      );
    expect(
      await writeTemplateLifecycle(base, { kind: 'move', folderId: null }, send),
    ).toMatchObject({ kind: 'saved' });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id + '/move',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ expectedRevision: revision, folderId: null }),
      }),
    );
    expect(await writeTemplateLifecycle(base, { kind: 'move', folderId }, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('archives by revision query and requires matching archived state', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        revision: nextRevision,
        template: { ...template, archivedAt: times.updatedAt },
      }),
    );
    expect(await writeTemplateLifecycle(base, { kind: 'archive' }, send)).toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id + '?expectedRevision=' + revision,
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(send.mock.calls[0]?.[1]?.body).toBeUndefined();
    expect(
      await writeTemplateLifecycle(base, { kind: 'archive' }, async () =>
        Response.json({ revision: nextRevision, template }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it('rejects archived sources, invalid destinations and unchanged revision', async () => {
    const send = vi.fn<typeof fetch>();
    expect(
      await writeTemplateLifecycle(
        { ...base, summary: { ...summary, archivedAt: times.updatedAt } },
        { kind: 'clone', folderId: null, title: 'Copy' },
        send,
      ),
    ).toEqual({ kind: 'invalid' });
    expect(await writeTemplateLifecycle(base, { kind: 'move', folderId: 'bad' }, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).not.toHaveBeenCalled();
    expect(
      await writeTemplateLifecycle(base, { kind: 'move', folderId: null }, async () =>
        Response.json({ revision, template: { ...template, folderId: null } }),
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
  ] as const)('does not retry lifecycle HTTP %i', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    expect(await writeTemplateLifecycle(base, { kind: 'archive' }, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe('Complete active order', () => {
  const ids = [other.id, id],
    rows = [summary, other];
  const confirmed = [
    { ...other, sortOrder: 0 },
    { ...summary, sortOrder: 1 },
  ];
  it('moves adjacent IDs without mutating source', () => {
    expect(moveTemplateOrder([id, other.id], 1, -1)).toEqual(ids);
    expect(moveTemplateOrder(ids, 0, -1)).toBeNull();
  });
  it('sends the exact original and desired permutations and validates canonical order', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: confirmed }));
    expect(await writeTemplateOrder(folderId, rows, ids, send)).toEqual({
      kind: 'saved',
      rows: confirmed,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/reorder',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ folderId, expectedIds: [id, other.id], templateIds: ids }),
      }),
    );
    expect(await writeTemplateOrder(folderId, rows, [id, id], send)).toEqual({ kind: 'invalid' });
    expect(
      await writeTemplateOrder(folderId, [summary, { ...other, folderId: null }], ids, send),
    ).toEqual({ kind: 'invalid' });
    expect(await writeTemplateOrder(folderId, rows, [id, other.id], send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('refuses incomplete, wrong-scope and out-of-order confirmations', async () => {
    for (const data of [
      [confirmed[0]],
      rows,
      [{ ...confirmed[0], folderId: null }, confirmed[1]],
    ]) {
      expect(
        await writeTemplateOrder(folderId, rows, ids, async () => Response.json({ data })),
      ).toEqual({ kind: 'uncertain' });
    }
  });
  it('reports conflict or lost transport without retries', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockRejectedValueOnce(new Error('lost'));
    expect(await writeTemplateOrder(folderId, rows, ids, send)).toEqual({ kind: 'conflict' });
    expect(await writeTemplateOrder(folderId, rows, ids, send)).toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
describe('Lifecycle server reads', () => {
  it('loads a scoped source and complete active destinations', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: uuid(10) }))
      .mockImplementationOnce(async () => Response.json({ revision, template }))
      .mockImplementationOnce(async () => Response.json(page([folder])));
    expect(await loadTrainerTemplateLifecycle(cookie, id, origin, send)).toEqual({
      kind: 'ready',
      snapshot: base,
      folders: [folder],
    });
    expect(send.mock.calls.map((call) => new Request(call[0]).url)).toEqual([
      origin + '/v1/users/me',
      origin + '/v1/workout-templates/' + id,
      origin + '/v1/template-folders?page=1&limit=100&status=active',
    ]);
  });
  it('uses capability identity without an account GET and suppresses content on later denial', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, template }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await loadTrainerTemplateLifecycle(cookie, id, origin, send, uuid(10))).toEqual({
      kind: 'forbidden',
    });
    expect(send.mock.calls.map(([input]) => new URL(new Request(input).url).pathname)).toEqual([
      '/v1/workout-templates/' + id,
      '/v1/template-folders',
    ]);
  });
  it('fails closed if destination list fails or omits current folder', async () => {
    for (const last of [() => new Response(null, { status: 403 }), () => Response.json(page([]))]) {
      const send = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(async () => Response.json({ id: uuid(10) }))
        .mockImplementationOnce(async () => Response.json({ revision, template }))
        .mockImplementationOnce(async () => last());
      expect((await loadTrainerTemplateLifecycle(cookie, id, origin, send)).kind).not.toBe('ready');
    }
  });
  it('does not load destinations for archived sources', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: uuid(10) }))
      .mockImplementationOnce(async () =>
        Response.json({ revision, template: { ...template, archivedAt: times.updatedAt } }),
      );
    expect(await loadTrainerTemplateLifecycle(cookie, id, origin, send)).toMatchObject({
      kind: 'ready',
      folders: [],
    });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('loads every active row for reorder rather than one 20-row page', async () => {
    const query = {
      folderId,
      folderStatus: 'active' as const,
      folderPage: 1,
      status: 'active' as const,
      page: 1,
    };
    const rows = Array.from({ length: 21 }, (_, i) => ({
      ...summary,
      id: uuid(100 + i),
      sortOrder: i,
    }));
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(page([folder])))
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () => Response.json(page(rows)));
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, send, true)).toMatchObject({
      kind: 'ready',
      templates: { data: rows, total: 21 },
    });
    expect(new Request(send.mock.calls[2]![0]).url).toContain('limit=100');
    const overflow = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(page([folder])))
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
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, overflow, true)).toEqual({
      kind: 'unavailable',
    });
  });
});
