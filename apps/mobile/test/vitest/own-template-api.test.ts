import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';
import type { createMobileApi } from '@/shared/api/client';
import {
  captureTemplateScope,
  createTemplateAttempts,
} from '@/features/workouts/model/received-template-api';
import {
  cloneOwnTemplate,
  readOwnLibrary,
  readOwnTemplate,
  writeOwnFolder,
} from '@/features/workouts/model/own-template-api';
import { canApplyOwn, type LibraryQuery } from '@/features/workouts/lib/own-template';
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const owner = uuid(1),
  folderId = uuid(2),
  id = uuid(3),
  other = uuid(4),
  rev = 'a'.repeat(64);
const times = {
  createdAt: '2026-12-07T09:00:00.000Z',
  updatedAt: '2026-12-07T09:00:00.000Z',
  archivedAt: null,
};
const folder = { id: folderId, name: 'Strength', sortOrder: 0, ...times };
const second = { ...folder, id: other, name: 'Other', sortOrder: 1 };
const row = { id, folderId, title: 'Plan', notes: null, sortOrder: 0, ...times };
const snapshot = { revision: rev, template: { ...row, exercises: [] } };
const filters: LibraryQuery = {
  folderId,
  folderStatus: 'active',
  folderPage: 1,
  status: 'active',
  page: 1,
};
const page = (data: unknown[], take: number) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
const response = (status: number, data?: unknown) => ({ response: { status }, data });
const clients: ReturnType<typeof createMobileQueryClient>[] = [];
function harness() {
  const client = createMobileQueryClient();
  clients.push(client);
  client.setQueryData(accountQueryKeys.me(owner), { id: owner });
  const get = vi.fn(),
    post = vi.fn(),
    patch = vi.fn(),
    del = vi.fn(),
    signOut = vi.fn(async () => undefined);
  const scope = captureTemplateScope(client, owner, {
    getScopedApi: (current) =>
      current()
        ? ({ GET: get, POST: post, PATCH: patch, DELETE: del } as unknown as ReturnType<
            typeof createMobileApi
          >)
        : null,
    signOut,
  });
  return { client, get, post, patch, del, signOut, scope, signal: new AbortController().signal };
}
beforeEach(() => {
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
});
afterEach(() => {
  clients.splice(0).forEach((c) => c.clear());
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});
describe('Mobile template cloning', () => {
  const copy = { ...snapshot, template: { ...snapshot.template, id: other, title: 'Plan copy' } };

  it('posts the reviewed revision and original folder exactly once', async () => {
    const h = harness();
    h.post.mockResolvedValueOnce(response(201, copy));

    expect(await cloneOwnTemplate(h.scope, snapshot, ' Plan copy ')).toEqual({
      kind: 'saved',
      id: other,
    });
    expect(h.post).toHaveBeenCalledExactlyOnceWith('/v1/workout-templates/{id}/clone', {
      params: { path: { id } },
      body: { expectedRevision: rev, title: 'Plan copy', folderId },
    });
  });

  it('does not send offline, archived or invalid clone requests', async () => {
    const h = harness();
    onlineManager.setOnline(false);
    expect(await cloneOwnTemplate(h.scope, snapshot, 'Plan copy')).toEqual({ kind: 'offline' });
    onlineManager.setOnline(true);
    const archived = {
      ...snapshot,
      template: { ...snapshot.template, archivedAt: times.updatedAt },
    };
    expect(await cloneOwnTemplate(h.scope, archived, 'Plan copy')).toEqual({ kind: 'invalid' });
    expect(await cloneOwnTemplate(h.scope, snapshot, '  ')).toEqual({ kind: 'invalid' });
    expect(h.post).not.toHaveBeenCalled();
  });

  it.each([
    [409, 'conflict'],
    [403, 'forbidden'],
    [503, 'uncertain'],
  ])('classifies %s without retrying the write', async (status, kind) => {
    const h = harness();
    h.post.mockResolvedValueOnce(response(status));
    expect(await cloneOwnTemplate(h.scope, snapshot, 'Plan copy')).toEqual({ kind });
    expect(h.post).toHaveBeenCalledOnce();
  });

  it.each([
    { id },
    { folderId: null },
    { title: 'Wrong copy title' },
    { archivedAt: times.updatedAt },
  ])('rejects an unconfirmed copy result %j', async (fields) => {
    const h = harness();
    h.post.mockResolvedValueOnce(
      response(201, { ...copy, template: { ...copy.template, ...fields } }),
    );
    expect(await cloneOwnTemplate(h.scope, snapshot, 'Plan copy')).toEqual({ kind: 'uncertain' });
    expect(h.post).toHaveBeenCalledOnce();
  });

  it('does not return a copy after the verified account changes', async () => {
    const h = harness();
    h.post.mockImplementationOnce(async () => {
      h.client.clear();
      h.client.setQueryData(accountQueryKeys.me(owner), { id: owner });
      return response(201, copy);
    });
    expect(await cloneOwnTemplate(h.scope, snapshot, 'Plan copy')).toEqual({
      kind: 'session_changed',
    });
  });
});

describe('Mobile own library', () => {
  it('loads exact folder scope and complete active order', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(response(200, page([folder, second], 100)))
      .mockResolvedValueOnce(response(200, folder))
      .mockResolvedValueOnce(response(200, page([row], 20)));
    expect(await readOwnLibrary(h.scope, filters, h.signal)).toMatchObject({
      folder,
      folders: { data: [folder, second] },
      templates: { data: [row] },
    });
    expect(h.get.mock.calls.map(([path, options]) => [path, options.params])).toEqual([
      ['/v1/template-folders', { query: { page: 1, limit: 100, status: 'active' } }],
      ['/v1/template-folders/{id}', { path: { id: folderId } }],
      ['/v1/workout-templates', { query: { page: 1, limit: 20, status: 'active', folderId } }],
    ]);
  });
  it('rejects foreign folder and wrong template scope', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(response(200, page([folder], 100)))
      .mockResolvedValueOnce(response(404));
    await expect(readOwnLibrary(h.scope, filters, h.signal)).rejects.toThrow();
    expect(h.get).toHaveBeenCalledTimes(2);
    h.get
      .mockResolvedValueOnce(response(200, page([folder], 100)))
      .mockResolvedValueOnce(response(200, folder))
      .mockResolvedValueOnce(response(200, page([{ ...row, folderId: null }], 20)));
    await expect(readOwnLibrary(h.scope, filters, h.signal)).rejects.toThrow();
  });
  it('rejects incomplete active order and stops on changed session', async () => {
    const h = harness();
    h.get.mockResolvedValueOnce(
      response(200, { data: [folder], meta: { total: 2, skip: 0, take: 100, totalPages: 1 } }),
    );
    await expect(readOwnLibrary(h.scope, filters, h.signal)).rejects.toThrow();
    h.get.mockImplementationOnce(async () => {
      h.client.clear();
      return response(401);
    });
    await expect(readOwnLibrary(h.scope, filters, h.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(h.signOut).not.toHaveBeenCalled();
  });
  it('allows incomplete or archived detail for review only', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(response(200, snapshot))
      .mockResolvedValueOnce(
        response(200, {
          ...snapshot,
          template: { ...snapshot.template, archivedAt: times.updatedAt },
        }),
      )
      .mockResolvedValueOnce(
        response(200, { ...snapshot, template: { ...snapshot.template, id: other } }),
      );
    expect(canApplyOwn(await readOwnTemplate(h.scope, id, h.signal))).toBe(false);
    expect(canApplyOwn(await readOwnTemplate(h.scope, id, h.signal))).toBe(false);
    await expect(readOwnTemplate(h.scope, id, h.signal)).rejects.toThrow();
  });
});
describe('Mobile folder operations', () => {
  it('creates, renames and archives with exact typed calls', async () => {
    const h = harness();
    h.post.mockResolvedValue(response(201, folder));
    h.patch.mockResolvedValue(response(200, { ...folder, name: 'New name' }));
    h.del.mockResolvedValue(response(200, { ...folder, archivedAt: times.updatedAt }));
    expect(await writeOwnFolder(h.scope, { kind: 'create', name: ' Strength ' })).toEqual({
      kind: 'saved',
    });
    expect(
      await writeOwnFolder(h.scope, { kind: 'rename', id: folderId, name: 'New name' }),
    ).toEqual({ kind: 'saved' });
    expect(await writeOwnFolder(h.scope, { kind: 'archive', id: folderId })).toEqual({
      kind: 'saved',
    });
    expect(h.post).toHaveBeenCalledExactlyOnceWith('/v1/template-folders', {
      body: { name: 'Strength' },
    });
    expect(h.patch).toHaveBeenCalledExactlyOnceWith('/v1/template-folders/{id}', {
      params: { path: { id: folderId } },
      body: { name: 'New name' },
    });
    expect(h.del).toHaveBeenCalledExactlyOnceWith('/v1/template-folders/{id}', {
      params: { path: { id: folderId } },
    });
  });
  it('reorders exact permutation and checks canonical compact result', async () => {
    const h = harness();
    h.patch
      .mockResolvedValueOnce(
        response(200, {
          data: [
            { ...second, sortOrder: 0 },
            { ...folder, sortOrder: 1 },
          ],
        }),
      )
      .mockResolvedValueOnce(response(200, { data: [folder, second] }));
    const intent = {
      kind: 'reorder' as const,
      expectedIds: [folderId, other],
      folderIds: [other, folderId],
    };
    expect(await writeOwnFolder(h.scope, intent)).toEqual({ kind: 'saved' });
    expect(await writeOwnFolder(h.scope, intent)).toEqual({ kind: 'uncertain' });
    expect(await writeOwnFolder(h.scope, { ...intent, folderIds: [folderId, folderId] })).toEqual({
      kind: 'invalid',
    });
    expect(h.patch).toHaveBeenCalledTimes(2);
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('never retries %i', async (status, kind) => {
    const h = harness();
    h.del.mockResolvedValue(response(status));
    expect(await writeOwnFolder(h.scope, { kind: 'archive', id: folderId })).toEqual({ kind });
    expect(h.del).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });
  it('rejects offline and stale session and mismatched response', async () => {
    const h = harness();
    onlineManager.setOnline(false);
    expect(await writeOwnFolder(h.scope, { kind: 'create', name: 'Strength' })).toEqual({
      kind: 'offline',
    });
    onlineManager.setOnline(true);
    h.post.mockResolvedValue(response(201, second));
    expect(await writeOwnFolder(h.scope, { kind: 'create', name: 'Strength' })).toEqual({
      kind: 'uncertain',
    });
    h.client.clear();
    expect(await writeOwnFolder(h.scope, { kind: 'create', name: 'Strength' })).toEqual({
      kind: 'session_changed',
    });
    expect(h.post).toHaveBeenCalledTimes(1);
  });
});
it('own and received application keys do not collide and own retries retain the exact key', async () => {
  const h = harness(),
    attempts = createTemplateAttempts();
  const makeKey = vi.fn().mockReturnValueOnce(uuid(10)).mockReturnValueOnce(uuid(11));
  h.post
    .mockRejectedValueOnce(new Error('lost'))
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(
      response(201, {
        id: uuid(12),
        athleteId: owner,
        createdById: owner,
        status: 'PLANNED',
        programAssignmentId: null,
        programWorkoutId: null,
      }),
    );
  expect(await attempts.apply(h.scope, id, rev, makeKey, 'own')).toEqual({ kind: 'uncertain' });
  expect(await attempts.apply(h.scope, id, rev, makeKey)).toEqual({ kind: 'uncertain' });
  expect(await attempts.apply(h.scope, id, rev, makeKey, 'own')).toEqual({
    kind: 'saved',
    id: uuid(12),
  });
  expect(h.post.mock.calls).toEqual([
    [
      '/v1/workouts/from-template',
      {
        body: { templateId: id, expectedRevision: rev },
        params: { header: { 'Idempotency-Key': uuid(10) } },
      },
    ],
    [
      '/v1/workouts/from-shared-template',
      {
        body: { shareId: id, expectedRevision: rev },
        params: { header: { 'Idempotency-Key': uuid(11) } },
      },
    ],
    [
      '/v1/workouts/from-template',
      {
        body: { templateId: id, expectedRevision: rev },
        params: { header: { 'Idempotency-Key': uuid(10) } },
      },
    ],
  ]);
});
