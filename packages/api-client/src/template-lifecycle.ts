import type { operations } from './generated/schema.js';
import { classifyHttpFailure } from './errors';

type Body<K extends 'clone' | 'move' | 'reorder'> =
  operations[`WorkoutTemplatesController_${K}_v1`]['requestBody']['content']['application/json'];
type ArchiveQuery = operations['WorkoutTemplatesController_archive_v1']['parameters']['query'];
export type LifecycleIntent =
  | { kind: 'clone'; title: string; folderId: string | null }
  | { kind: 'move'; folderId: string | null }
  | { kind: 'archive' };
export type LifecycleFailure = {
  kind:
    | 'invalid'
    | 'conflict'
    | 'unauthenticated'
    | 'forbidden'
    | 'not_found'
    | 'rate_limited'
    | 'uncertain';
};

type WriteResponse = { kind: 'response'; payload: unknown } | LifecycleFailure;

function failure(status: number): LifecycleFailure {
  if (status === 413) return { kind: 'invalid' };
  const kind = classifyHttpFailure(status);
  switch (kind) {
    case 'unauthenticated':
    case 'forbidden':
    case 'conflict':
      return { kind };
    case 'not-found':
      return { kind: 'not_found' };
    case 'throttled':
      return { kind: 'rate_limited' };
    case 'validation':
      return { kind: 'invalid' };
    default:
      return { kind: 'uncertain' };
  }
}
const root = '/backend/v1/workout-templates';
function request(method: string, body?: object): RequestInit {
  return {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(12000),
  };
}

// Caller owns input/snapshot validation and response reconciliation.
// Browser same-origin transport only: no fallback or automatic write retry.
async function write(
  send: typeof fetch,
  url: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  expectedStatus: number,
  body?: object,
): Promise<WriteResponse> {
  try {
    const response = await send(url, request(method, body));
    if (response.status !== expectedStatus) return failure(response.status);
    return { kind: 'response', payload: await response.json() };
  } catch {
    return { kind: 'uncertain' };
  }
}

export function sendTemplateLifecycle(
  send: typeof fetch,
  templateId: string,
  expectedRevision: string,
  intent: LifecycleIntent,
): Promise<WriteResponse> {
  const path = root + '/' + templateId;
  if (intent.kind === 'archive') {
    const query: ArchiveQuery = { expectedRevision };
    return write(send, path + '?' + new URLSearchParams(query), 'DELETE', 200);
  }
  if (intent.kind === 'clone') {
    const body: Body<'clone'> = {
      expectedRevision,
      folderId: intent.folderId,
      title: intent.title,
    };
    return write(send, path + '/clone', 'POST', 201, body);
  }
  const body: Body<'move'> = { expectedRevision, folderId: intent.folderId };
  return write(send, path + '/move', 'PATCH', 200, body);
}

export function sendTemplateOrder(
  send: typeof fetch,
  body: Body<'reorder'>,
): Promise<WriteResponse> {
  return write(send, root + '/reorder', 'PATCH', 200, body);
}

export function isChangedTemplateOrder(expectedIds: string[], templateIds: string[]): boolean {
  return (
    expectedIds.length > 0 &&
    expectedIds.length <= 100 &&
    new Set(expectedIds.map((id) => id.toLowerCase())).size === expectedIds.length &&
    templateIds.length === expectedIds.length &&
    new Set(templateIds).size === expectedIds.length &&
    templateIds.every((id) => expectedIds.includes(id)) &&
    !expectedIds.every((id, i) => id === templateIds[i])
  );
}
