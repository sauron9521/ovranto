import type { operations } from '@ovranto/api-client';
import {
  parseFolder,
  parseLibraryPage,
  folderLimit,
  type TemplateFolder,
} from '@/shared/lib/template-library';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';

type CreateBody =
  operations['TemplateFoldersController_create_v1']['requestBody']['content']['application/json'];
type ReorderBody =
  operations['TemplateFoldersController_reorder_v1']['requestBody']['content']['application/json'];
export type FolderIntent =
  | { kind: 'create'; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'archive'; id: string }
  | { kind: 'reorder'; expectedIds: string[]; folderIds: string[] };
export type FolderWriteResult = {
  kind:
    | 'saved'
    | 'invalid'
    | 'conflict'
    | 'unauthenticated'
    | 'forbidden'
    | 'not_found'
    | 'rate_limited'
    | 'uncertain';
};

export async function writeTemplateFolder(
  intent: FolderIntent,
  send: typeof fetch = fetch,
): Promise<FolderWriteResult> {
  let path = '/backend/v1/template-folders',
    method = 'POST',
    expected = 201,
    body: CreateBody | ReorderBody | undefined;
  if (intent.kind === 'create' || intent.kind === 'rename') {
    const name = intent.name.trim();
    if (name.length < 2 || name.length > 120) return { kind: 'invalid' };
    body = { name };
  }
  if (intent.kind === 'rename' || intent.kind === 'archive') {
    if (!isProgramUuid(intent.id)) return { kind: 'invalid' };
    path += '/' + encodeURIComponent(intent.id);
    method = intent.kind === 'rename' ? 'PATCH' : 'DELETE';
    expected = 200;
  }
  if (intent.kind === 'reorder') {
    const ids = intent.expectedIds,
      next = intent.folderIds;
    if (
      ids.length > folderLimit ||
      !ids.length ||
      ids.length !== next.length ||
      ids.some((id) => !isProgramUuid(id)) ||
      new Set(ids.map((id) => id.toLowerCase())).size !== ids.length ||
      new Set(next).size !== next.length ||
      next.some((id) => !ids.includes(id)) ||
      ids.every((id, i) => id === next[i])
    )
      return { kind: 'invalid' };
    path += '/reorder';
    method = 'PATCH';
    expected = 200;
    body = { expectedIds: ids, folderIds: next };
  }
  try {
    const response = await send(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(12000),
    });
    const status = response.status;
    if (status === 401) return { kind: 'unauthenticated' };
    if (status === 403) return { kind: 'forbidden' };
    if (status === 404) return { kind: 'not_found' };
    if (status === 409) return { kind: 'conflict' };
    if (status === 429) return { kind: 'rate_limited' };
    if ([400, 413, 422].includes(status)) return { kind: 'invalid' };
    if (status !== expected) return { kind: 'uncertain' };
    const payload: unknown = await response.json();
    if (intent.kind === 'reorder') {
      if (
        !payload ||
        typeof payload !== 'object' ||
        !('data' in payload) ||
        !Array.isArray(payload.data)
      )
        return { kind: 'uncertain' };
      const rows = payload.data as unknown[];
      const parsed = parseLibraryPage<TemplateFolder>(
        {
          data: rows,
          meta: { total: rows.length, skip: 0, take: folderLimit, totalPages: rows.length ? 1 : 0 },
        },
        1,
        folderLimit,
        'active',
        parseFolder,
      );
      if (
        !parsed ||
        rows.length !== intent.folderIds.length ||
        parsed.data.some((row, i) => row.id !== intent.folderIds[i] || row.sortOrder !== i)
      )
        return { kind: 'uncertain' };
    } else {
      const folder = parseFolder(payload);
      if (
        !folder ||
        (intent.kind !== 'create' && folder.id !== intent.id) ||
        (intent.kind === 'archive'
          ? folder.archivedAt === null
          : folder.archivedAt !== null || folder.name !== intent.name.trim())
      )
        return { kind: 'uncertain' };
    }
    return { kind: 'saved' };
  } catch {
    return { kind: 'uncertain' };
  }
}
