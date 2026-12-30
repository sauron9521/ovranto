import { createTrainerServerApiClient } from './trainer-server-api';
import { loadTrainerTemplateEditor } from './trainer-template-editor';
import {
  folderLimit,
  parseFolder,
  parseLibraryPage,
  type TemplateFolder,
} from '@/shared/lib/template-library';
import type { TemplateSnapshot } from '@/shared/lib/template-editor';

type Result =
  | { kind: 'ready'; snapshot: TemplateSnapshot; folders: TemplateFolder[] }
  | { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };
export async function loadTrainerTemplateLifecycle(
  cookie: string,
  id: string,
  origin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<Result> {
  const result = await loadTrainerTemplateEditor(cookie, { id }, origin, send, verifiedAccountId);
  if (result.kind !== 'ready') return result;
  if (!result.snapshot) return { kind: 'unavailable' };
  if (result.snapshot.summary.archivedAt)
    return { kind: 'ready', snapshot: result.snapshot, folders: [] };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    const response = await api.GET('/v1/template-folders', {
      params: { query: { page: 1, limit: folderLimit, status: 'active' } },
    });
    if (response.response.status === 401) return { kind: 'unauthenticated' };
    if (response.response.status === 403) return { kind: 'forbidden' };
    if (response.response.status !== 200) return { kind: 'unavailable' };
    const folders = parseLibraryPage(response.data, 1, folderLimit, 'active', parseFolder);
    if (
      !folders ||
      folders.total > folderLimit ||
      (result.snapshot.summary.folderId !== null &&
        !folders.data.some((folder) => folder.id === result.snapshot!.summary.folderId))
    )
      return { kind: 'unavailable' };
    return { kind: 'ready', snapshot: result.snapshot, folders: folders.data };
  } catch {
    return { kind: 'unavailable' };
  }
}
