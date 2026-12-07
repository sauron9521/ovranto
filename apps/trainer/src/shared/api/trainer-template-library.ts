import { createTrainerServerApiClient } from './trainer-server-api';
import {
  folderLimit,
  templatePageSize,
  parseFolder,
  parseTemplateSummary,
  parseLibraryPage,
  type LibraryQuery,
  type TemplateFolder,
  type TemplateSummary,
} from '@/shared/lib/template-library';

type Page<T> = { data: T[]; total: number; totalPages: number };
type Result =
  | {
      kind: 'ready';
      folders: Page<TemplateFolder>;
      folder: TemplateFolder | null;
      templates: Page<TemplateSummary>;
    }
  | { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };
function failure(status: number): Result {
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
export async function loadTrainerTemplateLibrary(
  cookie: string,
  query: LibraryQuery,
  origin?: string,
  send: typeof fetch = fetch,
  completeOrder = false,
): Promise<Result> {
  if (completeOrder && (query.status !== 'active' || query.page !== 1))
    return { kind: 'unavailable' };
  const templateLimit = completeOrder ? 100 : templatePageSize;
  if (!cookie) return { kind: 'unauthenticated' };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    const limit = query.folderStatus === 'active' ? folderLimit : templatePageSize;
    const foldersResult = await api.GET('/v1/template-folders', {
      params: { query: { page: query.folderPage, limit, status: query.folderStatus } },
    });
    if (foldersResult.response.status !== 200) return failure(foldersResult.response.status);
    const folders = parseLibraryPage(
      foldersResult.data,
      query.folderPage,
      limit,
      query.folderStatus,
      parseFolder,
    );
    if (!folders || (query.folderStatus === 'active' && folders.total > folderLimit))
      return { kind: 'unavailable' };
    let folder: TemplateFolder | null = null;
    if (query.folderId) {
      const selected = await api.GET('/v1/template-folders/{id}', {
        params: { path: { id: query.folderId } },
      });
      if (selected.response.status !== 200) return failure(selected.response.status);
      folder = parseFolder(selected.data);
      if (!folder || folder.id.toLowerCase() !== query.folderId.toLowerCase())
        return { kind: 'unavailable' };
    }
    const response = await api.GET('/v1/workout-templates', {
      params: {
        query: {
          page: query.page,
          limit: templateLimit,
          status: query.status,
          folderId: query.folderId,
        },
      },
    });
    if (response.response.status !== 200) return failure(response.response.status);
    const templates = parseLibraryPage(
      response.data,
      query.page,
      templateLimit,
      query.status,
      parseTemplateSummary,
    );
    if (
      !templates ||
      (completeOrder && (templates.total > templateLimit || folder?.archivedAt)) ||
      templates.data.some((row) => row.folderId?.toLowerCase() !== folder?.id.toLowerCase()) ||
      (folder?.archivedAt && query.status === 'active' && templates.total > 0)
    )
      return { kind: 'unavailable' };
    return { kind: 'ready', folders, folder, templates };
  } catch {
    return { kind: 'unavailable' };
  }
}
