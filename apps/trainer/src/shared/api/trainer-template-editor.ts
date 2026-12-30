import { createTrainerServerApiClient, readTrainerAccount } from './trainer-server-api';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { parseTemplateSnapshot, type TemplateSnapshot } from '@/shared/lib/template-editor';
import { parseFolder, type TemplateFolder } from '@/shared/lib/template-library';
type Failure = { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };
type Result =
  | {
      kind: 'ready';
      trainerId: string;
      snapshot: TemplateSnapshot | null;
      folder: TemplateFolder | null;
    }
  | Failure;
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
export async function loadTrainerTemplateEditor(
  cookie: string,
  target: { id: string } | { folderId: string | null },
  origin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<Result> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (
    'id' in target
      ? !isProgramUuid(target.id)
      : target.folderId !== null && !isProgramUuid(target.folderId)
  )
    return { kind: 'not_found' };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    // Use only the fresh server-side capability identity; legacy callers
    // must establish their account before requesting private resources.
    const account = await readTrainerAccount(api, verifiedAccountId);
    if (account.kind !== 'ready') return account;
    let snapshot: TemplateSnapshot | null = null,
      folder: TemplateFolder | null = null;
    if ('id' in target) {
      const response = await api.GET('/v1/workout-templates/{id}', {
        params: { path: { id: target.id } },
      });
      if (response.response.status !== 200) return failure(response.response.status);
      snapshot = parseTemplateSnapshot(response.data, target.id);
      if (!snapshot) return { kind: 'unavailable' };
    } else if (target.folderId) {
      const response = await api.GET('/v1/template-folders/{id}', {
        params: { path: { id: target.folderId } },
      });
      if (response.response.status !== 200) return failure(response.response.status);
      folder = parseFolder(response.data);
      if (!folder || folder.id.toLowerCase() !== target.folderId.toLowerCase())
        return { kind: 'unavailable' };
      if (folder.archivedAt) return { kind: 'not_found' };
    }
    return { kind: 'ready', trainerId: account.id, snapshot, folder };
  } catch {
    return { kind: 'unavailable' };
  }
}
