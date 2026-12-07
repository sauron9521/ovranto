import type { operations } from '@ovranto/api-client';
import { uuid } from '../lib/received-template';
import { folderSchema } from '../lib/own-template';
type Body =
  operations['TemplateFoldersController_create_v1']['requestBody']['content']['application/json'];
type OrderBody =
  operations['TemplateFoldersController_reorder_v1']['requestBody']['content']['application/json'];
export type FolderIntent =
  | { kind: 'create'; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'archive'; id: string }
  | { kind: 'reorder'; expectedIds: string[]; folderIds: string[] };
export type FolderResult = {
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
export async function writeOwnFolder(
  intent: FolderIntent,
  send: typeof fetch = fetch,
): Promise<FolderResult> {
  let path = '/backend/v1/template-folders',
    method = 'POST',
    expected = 201,
    body: Body | OrderBody | undefined;
  if (intent.kind === 'create' || intent.kind === 'rename') {
    const name = intent.name.trim();
    if (name.length < 2 || name.length > 120) return { kind: 'invalid' };
    body = { name };
  }
  if (intent.kind === 'rename' || intent.kind === 'archive') {
    if (!uuid.safeParse(intent.id).success) return { kind: 'invalid' };
    path += '/' + intent.id;
    method = intent.kind === 'rename' ? 'PATCH' : 'DELETE';
    expected = 200;
  }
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
    path += '/reorder';
    method = 'PATCH';
    expected = 200;
    body = { expectedIds, folderIds };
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
    if (status !== expected)
      return {
        kind:
          status === 401
            ? 'unauthenticated'
            : status === 403
              ? 'forbidden'
              : status === 404
                ? 'not_found'
                : status === 409
                  ? 'conflict'
                  : status === 429
                    ? 'rate_limited'
                    : [400, 413, 422].includes(status)
                      ? 'invalid'
                      : 'uncertain',
      };
    const value: unknown = await response.json();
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
    return { kind: 'uncertain' };
  }
}
