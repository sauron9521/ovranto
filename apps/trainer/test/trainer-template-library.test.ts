import { describe, expect, it, vi } from 'vitest';
import { loadTrainerTemplateLibrary } from '../src/shared/api/trainer-template-library';
import { libraryHref, parseLibraryQuery, parseFolder } from '../src/shared/lib/template-library';
import { writeTemplateFolder } from '../src/features/workout-templates/lib/write-template-folder';

const id = '123e4567-e89b-42d3-a456-426614174000',
  other = '123e4567-e89b-42d3-a456-426614174001';
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const folder = { id, name: 'Strength', sortOrder: 0, ...times };
const second = { ...folder, id: other, name: 'Cardio', sortOrder: 1 };
const template = { id: other, folderId: id, title: 'Workout', notes: null, sortOrder: 0, ...times };
const origin = 'https://trainer-api.internal.test',
  cookie = '__Host-sid=opaque';
const list = (data: unknown[], take: number) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
const query = parseLibraryQuery({ folderId: id });
describe('Trainer template library', () => {
  it('normalizes untrusted query and preserves independent filters', () => {
    expect(
      parseLibraryQuery({ folderId: ['bad'], page: '10001', folderPage: '9', status: 'bad' }),
    ).toEqual({
      folderId: undefined,
      folderStatus: 'active',
      folderPage: 1,
      status: 'active',
      page: 1,
    });
    expect(
      libraryHref(
        parseLibraryQuery({
          folderId: id,
          folderStatus: 'archived',
          folderPage: '2',
          status: 'archived',
          page: '3',
        }),
      ),
    ).toBe(
      '/workspace/templates?folderId=' +
        id +
        '&folderStatus=archived&folderPage=2&status=archived&page=3',
    );
  });
  it('requests only versioned scoped no-store pages and verifies selected folder', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(list([folder], 100)))
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () => Response.json(list([template], 20)));
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, send)).toMatchObject({
      kind: 'ready',
      folder,
      templates: { data: [template] },
    });
    expect(send.mock.calls.map((call) => new Request(call[0]).url)).toEqual([
      origin + '/v1/template-folders?page=1&limit=100&status=active',
      origin + '/v1/template-folders/' + id,
      origin + '/v1/workout-templates?page=1&limit=20&status=active&folderId=' + id,
    ]);
    for (const call of send.mock.calls) {
      const r = new Request(call[0]);
      expect(r.headers.get('cookie')).toBe(cookie);
      expect(r.cache).toBe('no-store');
      expect(r.redirect).toBe('error');
    }
  });
  it('does not request template content for a foreign folder, and hides partial results', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(list([], 100)))
      .mockImplementationOnce(async () => new Response(null, { status: 404 }));
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, send)).toEqual({
      kind: 'not_found',
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(await loadTrainerTemplateLibrary('', query, origin, send)).toEqual({
      kind: 'unauthenticated',
    });
  });
  it.each([401, 403, 503])('returns only failure for HTTP %i after folder load', async (status) => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(list([folder], 100)))
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () => new Response(null, { status }));
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, send)).toEqual({
      kind: status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : 'unavailable',
    });
  });
  it('rejects duplicate rows, invalid dates, and mismatched folder scope', async () => {
    expect(parseFolder({ ...folder, archivedAt: 'bad' })).toBeNull();
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(list([folder, folder], 100)));
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, send)).toEqual({
      kind: 'unavailable',
    });
    const mismatch = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(list([folder], 100)))
      .mockImplementationOnce(async () => Response.json(folder))
      .mockImplementationOnce(async () =>
        Response.json(list([{ ...template, folderId: null }], 20)),
      );
    expect(await loadTrainerTemplateLibrary(cookie, query, origin, mismatch)).toEqual({
      kind: 'unavailable',
    });
  });
});
describe('folder writer', () => {
  it('creates with trimmed name, one same-origin request', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(folder, { status: 201 }));
    expect(await writeTemplateFolder({ kind: 'create', name: ' Strength ' }, send)).toEqual({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/template-folders',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'Strength' }),
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
      }),
    );
  });
  it('requires matching canonical rename and archive confirmations', async () => {
    expect(
      await writeTemplateFolder({ kind: 'rename', id, name: 'Strength' }, async () =>
        Response.json(folder),
      ),
    ).toEqual({ kind: 'saved' });
    expect(
      await writeTemplateFolder({ kind: 'rename', id, name: 'Strength' }, async () =>
        Response.json(second),
      ),
    ).toEqual({ kind: 'uncertain' });
    expect(
      await writeTemplateFolder({ kind: 'archive', id }, async () => Response.json(folder)),
    ).toEqual({ kind: 'uncertain' });
    expect(
      await writeTemplateFolder({ kind: 'archive', id }, async () =>
        Response.json({ ...folder, archivedAt: times.updatedAt }),
      ),
    ).toEqual({ kind: 'saved' });
  });
  it('sends the full expected order and verifies the exact permutation', async () => {
    const intent = { kind: 'reorder' as const, expectedIds: [id, other], folderIds: [other, id] };
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        data: [
          { ...second, sortOrder: 0 },
          { ...folder, sortOrder: 1 },
        ],
      }),
    );
    expect(await writeTemplateFolder(intent, send)).toEqual({ kind: 'saved' });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/template-folders/reorder',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ expectedIds: [id, other], folderIds: [other, id] }),
      }),
    );
    expect(
      await writeTemplateFolder(intent, async () => Response.json({ data: [folder, second] })),
    ).toEqual({ kind: 'uncertain' });
    expect(await writeTemplateFolder({ ...intent, folderIds: [id, id] }, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('does not retry %i', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    expect(await writeTemplateFolder({ kind: 'create', name: 'Strength' }, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('treats transport loss as uncertain without retry', async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new Error('lost'));
    expect(await writeTemplateFolder({ kind: 'create', name: 'Strength' }, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
