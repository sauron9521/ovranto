import { onlineManager } from '@tanstack/react-query';
import { assertCurrent, scopedApi, verifyRead, type TemplateScope } from './received-template-api';
import { revision, uuid } from '../lib/received-template';
import {
  folderSchema,
  summarySchema,
  parseOwnPage,
  parseOwnSnapshot,
  type LibraryQuery,
  type OwnFolder,
  type OwnSnapshot,
} from '../lib/own-template';

export async function readOwnLibrary(
  scope: TemplateScope,
  query: LibraryQuery,
  signal: AbortSignal,
) {
  if (
    (query.folderId !== null && !uuid.safeParse(query.folderId).success) ||
    ![query.page, query.folderPage].every((p) => Number.isSafeInteger(p) && p >= 1 && p <= 10000) ||
    !['active', 'archived'].includes(query.status) ||
    !['active', 'archived'].includes(query.folderStatus) ||
    (query.folderStatus === 'active' && query.folderPage !== 1)
  )
    throw new Error('Invalid library query');
  const api = scopedApi(scope, signal);
  const limit = query.folderStatus === 'active' ? 100 : 20;
  const result = await api.GET('/v1/template-folders', {
    params: { query: { page: query.folderPage, limit, status: query.folderStatus } },
    signal,
  });
  await verifyRead(scope, result.response.status, signal);
  const folders = parseOwnPage(
    result.data,
    query.folderPage,
    limit,
    query.folderStatus,
    folderSchema,
  );
  if (!folders || (query.folderStatus === 'active' && folders.total > 100))
    throw new Error('Invalid folder page');
  let folder: OwnFolder | null = null;
  if (query.folderId) {
    assertCurrent(scope, signal);
    const response = await api.GET('/v1/template-folders/{id}', {
      params: { path: { id: query.folderId } },
      signal,
    });
    await verifyRead(scope, response.response.status, signal);
    const parsed = folderSchema.safeParse(response.data);
    if (!parsed.success || parsed.data.id !== query.folderId) throw new Error('Invalid folder');
    folder = parsed.data;
  }
  assertCurrent(scope, signal);
  const response = await api.GET('/v1/workout-templates', {
    params: {
      query: {
        page: query.page,
        limit: 20,
        status: query.status,
        ...(query.folderId ? { folderId: query.folderId } : {}),
      },
    },
    signal,
  });
  await verifyRead(scope, response.response.status, signal);
  assertCurrent(scope, signal);
  const templates = parseOwnPage(response.data, query.page, 20, query.status, summarySchema);
  if (
    !templates ||
    templates.data.some((row) => row.folderId !== query.folderId) ||
    (folder?.archivedAt && query.status === 'active' && templates.total > 0)
  )
    throw new Error('Invalid template page');
  return { folders, folder, templates };
}
export async function readOwnTemplate(scope: TemplateScope, id: string, signal: AbortSignal) {
  if (!uuid.safeParse(id).success) throw new Error('Invalid template ID');
  const response = await scopedApi(scope, signal).GET('/v1/workout-templates/{id}', {
    params: { path: { id } },
    signal,
  });
  await verifyRead(scope, response.response.status, signal);
  assertCurrent(scope, signal);
  const snapshot = parseOwnSnapshot(response.data, id);
  if (!snapshot) throw new Error('Invalid template snapshot');
  return snapshot;
}
export type FolderIntent =
  | { kind: 'create'; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'archive'; id: string }
  | { kind: 'reorder'; expectedIds: string[]; folderIds: string[] };
type OwnWriteFailure =
  | 'invalid'
  | 'conflict'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'uncertain'
  | 'offline'
  | 'session_changed';
export type FolderResult = { kind: 'saved' | OwnWriteFailure };
type CloneResult = { kind: 'saved'; id: string } | { kind: OwnWriteFailure };

async function classifyWriteFailure(
  scope: TemplateScope,
  status: number,
): Promise<{ kind: OwnWriteFailure }> {
  switch (status) {
    case 401:
      await scope.signOut();
      return { kind: 'unauthenticated' };
    case 403:
      return { kind: 'forbidden' };
    case 404:
      return { kind: 'not_found' };
    case 409:
      return { kind: 'conflict' };
    case 429:
      return { kind: 'rate_limited' };
    case 400:
    case 413:
    case 422:
      return { kind: 'invalid' };
    default:
      return { kind: 'uncertain' };
  }
}

export async function cloneOwnTemplate(
  scope: TemplateScope,
  source: OwnSnapshot,
  name: string,
): Promise<CloneResult> {
  if (!scope.isCurrent()) return { kind: 'session_changed' };
  if (!onlineManager.isOnline()) return { kind: 'offline' };
  const { id, folderId, archivedAt } = source.template;
  const title = name.trim();
  if (
    archivedAt !== null ||
    !uuid.safeParse(id).success ||
    !revision.safeParse(source.revision).success ||
    (folderId !== null && !uuid.safeParse(folderId).success) ||
    title.length < 2 ||
    title.length > 120
  )
    return { kind: 'invalid' };

  try {
    const response = await scopedApi(scope).POST('/v1/workout-templates/{id}/clone', {
      params: { path: { id } },
      body: { title, expectedRevision: source.revision, folderId },
    });
    if (!scope.isCurrent()) return { kind: 'session_changed' };
    if (response.response.status !== 201) {
      return await classifyWriteFailure(scope, response.response.status);
    }
    const copy = parseOwnSnapshot(response.data, null)?.template;
    if (
      !copy ||
      copy.id.toLowerCase() === id.toLowerCase() ||
      copy.folderId !== folderId ||
      copy.title !== title ||
      copy.archivedAt !== null
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', id: copy.id };
  } catch {
    return { kind: scope.isCurrent() ? 'uncertain' : 'session_changed' };
  }
}

export async function writeOwnFolder(
  scope: TemplateScope,
  intent: FolderIntent,
): Promise<FolderResult> {
  if (!scope.isCurrent()) return { kind: 'session_changed' };
  if (!onlineManager.isOnline()) return { kind: 'offline' };
  if (
    (intent.kind === 'create' || intent.kind === 'rename') &&
    (intent.name.trim().length < 2 || intent.name.trim().length > 120)
  )
    return { kind: 'invalid' };
  if ((intent.kind === 'rename' || intent.kind === 'archive') && !uuid.safeParse(intent.id).success)
    return { kind: 'invalid' };
  if (intent.kind === 'reorder') {
    const { expectedIds, folderIds } = intent;
    if (
      !expectedIds.length ||
      expectedIds.length > 100 ||
      expectedIds.length !== folderIds.length ||
      expectedIds.some((id) => !uuid.safeParse(id).success) ||
      new Set(expectedIds.map((id) => id.toLowerCase())).size !== expectedIds.length ||
      new Set(folderIds).size !== folderIds.length ||
      folderIds.some((id) => !expectedIds.includes(id)) ||
      expectedIds.every((id, i) => id === folderIds[i])
    )
      return { kind: 'invalid' };
  }
  try {
    const api = scopedApi(scope);
    const response =
      intent.kind === 'create'
        ? await api.POST('/v1/template-folders', { body: { name: intent.name.trim() } })
        : intent.kind === 'rename'
          ? await api.PATCH('/v1/template-folders/{id}', {
              params: { path: { id: intent.id } },
              body: { name: intent.name.trim() },
            })
          : intent.kind === 'archive'
            ? await api.DELETE('/v1/template-folders/{id}', { params: { path: { id: intent.id } } })
            : await api.PATCH('/v1/template-folders/reorder', {
                body: { expectedIds: intent.expectedIds, folderIds: intent.folderIds },
              });
    if (!scope.isCurrent()) return { kind: 'session_changed' };
    const status = response.response.status;
    if (status !== (intent.kind === 'create' ? 201 : 200)) {
      return await classifyWriteFailure(scope, status);
    }
    const value: unknown = response.data;
    if (intent.kind === 'reorder') {
      if (
        !value ||
        typeof value !== 'object' ||
        !('data' in value) ||
        !Array.isArray(value.data) ||
        value.data.length !== intent.folderIds.length
      )
        return { kind: 'uncertain' };
      for (const [i, raw] of value.data.entries()) {
        const row = folderSchema.safeParse(raw);
        if (
          !row.success ||
          row.data.id !== intent.folderIds[i] ||
          row.data.sortOrder !== i ||
          row.data.archivedAt !== null
        )
          return { kind: 'uncertain' };
      }
    } else {
      const row = folderSchema.safeParse(value);
      if (
        !row.success ||
        (intent.kind !== 'create' && row.data.id !== intent.id) ||
        (intent.kind === 'archive'
          ? row.data.archivedAt === null
          : row.data.archivedAt !== null || row.data.name !== intent.name.trim())
      )
        return { kind: 'uncertain' };
    }
    return { kind: 'saved' };
  } catch {
    return { kind: scope.isCurrent() ? 'uncertain' : 'session_changed' };
  }
}
