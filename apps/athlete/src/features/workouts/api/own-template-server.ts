import { getApiUpstreamOrigin, readConfiguredApiOrigin } from '@shared/api/upstream.mjs';
import { uuid } from '../lib/received-template';
import {
  folderSchema,
  summarySchema,
  parseOwnPage,
  parseOwnSnapshot,
  type LibraryQuery,
  type LibraryPage,
  type OwnFolder,
  type OwnSummary,
} from '../lib/own-template';

type Failure = { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };
export type OwnLibrary = {
  kind: 'ready';
  folders: LibraryPage<OwnFolder>;
  folder: OwnFolder | null;
  templates: LibraryPage<OwnSummary>;
};
function failure(status: number): Failure {
  return {
    kind:
      status === 401
        ? 'unauthenticated'
        : status === 403
          ? 'forbidden'
          : status === 404
            ? 'not_found'
            : 'unavailable',
  };
}
function read(cookie: string, path: string, origin: string | undefined, send: typeof fetch) {
  return send((origin ?? getApiUpstreamOrigin(readConfiguredApiOrigin())) + '/v1/' + path, {
    headers: { cookie, accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
}
export async function loadOwnLibrary(
  cookie: string,
  query: LibraryQuery,
  origin?: string,
  send: typeof fetch = fetch,
): Promise<OwnLibrary | Failure> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (
    (query.folderId !== null && !uuid.safeParse(query.folderId).success) ||
    ![query.page, query.folderPage].every((p) => Number.isSafeInteger(p) && p >= 1 && p <= 10000) ||
    !['active', 'archived'].includes(query.status) ||
    !['active', 'archived'].includes(query.folderStatus) ||
    (query.folderStatus === 'active' && query.folderPage !== 1)
  )
    return { kind: 'unavailable' };
  try {
    const limit = query.folderStatus === 'active' ? 100 : 20;
    const folderResponse = await read(
      cookie,
      'template-folders?page=' +
        query.folderPage +
        '&limit=' +
        limit +
        '&status=' +
        query.folderStatus,
      origin,
      send,
    );
    if (folderResponse.status !== 200) return failure(folderResponse.status);
    const folders = parseOwnPage(
      await folderResponse.json(),
      query.folderPage,
      limit,
      query.folderStatus,
      folderSchema,
    );
    if (!folders || (query.folderStatus === 'active' && folders.total > 100))
      return { kind: 'unavailable' };
    let folder: OwnFolder | null = null;
    if (query.folderId) {
      const response = await read(cookie, 'template-folders/' + query.folderId, origin, send);
      if (response.status !== 200) return failure(response.status);
      const parsed = folderSchema.safeParse(await response.json());
      if (!parsed.success || parsed.data.id !== query.folderId) return { kind: 'unavailable' };
      folder = parsed.data;
    }
    const params = new URLSearchParams({
      page: String(query.page),
      limit: '20',
      status: query.status,
    });
    if (query.folderId) params.set('folderId', query.folderId);
    const response = await read(cookie, 'workout-templates?' + params, origin, send);
    if (response.status !== 200) return failure(response.status);
    const templates = parseOwnPage(
      await response.json(),
      query.page,
      20,
      query.status,
      summarySchema,
    );
    if (
      !templates ||
      templates.data.some((row) => row.folderId !== query.folderId) ||
      (folder?.archivedAt && query.status === 'active' && templates.total > 0)
    )
      return { kind: 'unavailable' };
    return { kind: 'ready', folders, folder, templates };
  } catch {
    return { kind: 'unavailable' };
  }
}
export async function loadOwnTemplate(
  cookie: string,
  id: string,
  origin?: string,
  send: typeof fetch = fetch,
) {
  if (!cookie) return { kind: 'unauthenticated' } as const;
  if (!uuid.safeParse(id).success) return { kind: 'not_found' } as const;
  try {
    const response = await read(cookie, 'workout-templates/' + id, origin, send);
    if (response.status !== 200) return failure(response.status);
    const snapshot = parseOwnSnapshot(await response.json(), id);
    return snapshot ? { kind: 'ready' as const, snapshot } : { kind: 'unavailable' as const };
  } catch {
    return { kind: 'unavailable' } as const;
  }
}

export async function loadOwnTemplateDestination(
  cookie: string,
  folderId: string | null,
  origin?: string,
  send: typeof fetch = fetch,
) {
  if (!cookie) return { kind: 'unauthenticated' } as const;
  if (folderId === null) return { kind: 'ready', folder: null } as const;
  if (!uuid.safeParse(folderId).success) return { kind: 'not_found' } as const;
  try {
    const response = await read(cookie, 'template-folders/' + folderId, origin, send);
    if (response.status !== 200) return failure(response.status);
    const folder = folderSchema.safeParse(await response.json());
    if (!folder.success || folder.data.id !== folderId) return { kind: 'unavailable' } as const;
    if (folder.data.archivedAt) return { kind: 'not_found' } as const;
    return { kind: 'ready', folder: folder.data } as const;
  } catch {
    return { kind: 'unavailable' } as const;
  }
}

export async function loadOwnLifecycle(
  cookie: string,
  id: string,
  origin?: string,
  send: typeof fetch = fetch,
) {
  const result = await loadOwnTemplate(cookie, id, origin, send);
  if (result.kind !== 'ready') return result;
  const { snapshot } = result;
  if (snapshot.template.archivedAt !== null)
    return { kind: 'ready' as const, snapshot, folders: [] as OwnFolder[] };
  try {
    const response = await read(
      cookie,
      'template-folders?page=1&limit=100&status=active',
      origin,
      send,
    );
    if (response.status !== 200) return failure(response.status);
    const folders = parseOwnPage(await response.json(), 1, 100, 'active', folderSchema);
    if (
      !folders ||
      folders.total > 100 ||
      (snapshot.template.folderId !== null &&
        !folders.data.some((row) => row.id === snapshot.template.folderId))
    )
      return { kind: 'unavailable' as const };
    return { kind: 'ready' as const, snapshot, folders: folders.data };
  } catch {
    return { kind: 'unavailable' as const };
  }
}
export async function loadOwnTemplateOrder(
  cookie: string,
  folderId: string | null,
  origin?: string,
  send: typeof fetch = fetch,
) {
  const destination = await loadOwnTemplateDestination(cookie, folderId, origin, send);
  if (destination.kind !== 'ready') return destination;
  try {
    const params = new URLSearchParams({ page: '1', limit: '100', status: 'active' });
    if (folderId) params.set('folderId', folderId);
    const response = await read(cookie, 'workout-templates?' + params, origin, send);
    if (response.status !== 200) return failure(response.status);
    const rows = parseOwnPage(await response.json(), 1, 100, 'active', summarySchema);
    if (!rows || rows.total > 100 || rows.data.some((row) => row.folderId !== folderId))
      return { kind: 'unavailable' as const };
    return { kind: 'ready' as const, folder: destination.folder, rows: rows.data };
  } catch {
    return { kind: 'unavailable' as const };
  }
}
