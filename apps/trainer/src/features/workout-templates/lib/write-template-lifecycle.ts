import type { operations } from '@ovranto/api-client';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { isDraftRevision } from '@/shared/lib/program-draft-content';
import {
  parseTemplateSnapshot,
  sameTemplateContent,
  templateContent,
  type TemplateDraft,
  type TemplateSnapshot,
} from '@/shared/lib/template-editor';
import { parseTemplateSummary, type TemplateSummary } from '@/shared/lib/template-library';

type Body<K extends 'move' | 'clone' | 'reorder'> =
  operations[`WorkoutTemplatesController_${K}_v1`]['requestBody']['content']['application/json'];
type ArchiveQuery = operations['WorkoutTemplatesController_archive_v1']['parameters']['query'];
export type LifecycleIntent =
  | { kind: 'clone'; folderId: string | null; title: string }
  | { kind: 'move'; folderId: string | null }
  | { kind: 'archive' };
type Failure = {
  kind:
    | 'invalid'
    | 'conflict'
    | 'unauthenticated'
    | 'forbidden'
    | 'not_found'
    | 'rate_limited'
    | 'uncertain';
};
export type LifecycleResult = { kind: 'saved'; snapshot: TemplateSnapshot } | Failure;
export type OrderResult = { kind: 'saved'; rows: TemplateSummary[] } | Failure;

function failure(status: number): Failure {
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
function childIds(draft: TemplateDraft) {
  return draft.exercises.flatMap((ex) => [ex.key, ...ex.sets.map((set) => set.key)]);
}
function samePrescription(a: TemplateDraft, b: TemplateDraft) {
  return (
    sameTemplateContent(templateContent(a), templateContent(b)) &&
    a.exercises.every((ex, i) => ex.name === b.exercises[i]?.name)
  );
}

export async function writeTemplateLifecycle(
  base: TemplateSnapshot,
  intent: LifecycleIntent,
  send: typeof fetch = fetch,
): Promise<LifecycleResult> {
  const { summary, revision, draft } = base;
  if (
    !isProgramUuid(summary.id) ||
    !isDraftRevision(revision) ||
    summary.archivedAt !== null ||
    !templateContent(draft)
  )
    return { kind: 'invalid' };
  const folderId = intent.kind === 'archive' ? summary.folderId : intent.folderId;
  if (folderId !== null && !isProgramUuid(folderId)) return { kind: 'invalid' };
  if (intent.kind === 'move' && folderId === summary.folderId) return { kind: 'invalid' };
  const title = intent.kind === 'clone' ? intent.title.trim() : draft.title;
  if (title.length < 2 || title.length > 120) return { kind: 'invalid' };
  const path = root + '/' + summary.id;
  const archiveQuery: ArchiveQuery = { expectedRevision: revision };
  const url =
    intent.kind === 'archive'
      ? path + '?' + new URLSearchParams(archiveQuery)
      : path + '/' + intent.kind;
  const body =
    intent.kind === 'clone'
      ? ({ expectedRevision: revision, folderId, title } satisfies Body<'clone'>)
      : intent.kind === 'move'
        ? ({ expectedRevision: revision, folderId } satisfies Body<'move'>)
        : undefined;
  try {
    const response = await send(
      url,
      request(intent.kind === 'clone' ? 'POST' : intent.kind === 'move' ? 'PATCH' : 'DELETE', body),
    );
    if (response.status !== (intent.kind === 'clone' ? 201 : 200)) return failure(response.status);
    const snapshot = parseTemplateSnapshot(
      await response.json(),
      intent.kind === 'clone' ? undefined : summary.id,
    );
    if (
      !snapshot ||
      snapshot.revision === revision ||
      snapshot.summary.folderId !== folderId ||
      (snapshot.summary.archivedAt !== null) !== (intent.kind === 'archive') ||
      !samePrescription({ ...draft, title }, snapshot.draft)
    )
      return { kind: 'uncertain' };
    const oldIds = childIds(draft).map((id) => id.toLowerCase()),
      newIds = childIds(snapshot.draft).map((id) => id.toLowerCase());
    if (intent.kind === 'clone') {
      if (
        snapshot.summary.id.toLowerCase() === summary.id.toLowerCase() ||
        newIds.some(
          (id) =>
            oldIds.includes(id) ||
            id === summary.id.toLowerCase() ||
            id === snapshot.summary.id.toLowerCase(),
        )
      )
        return { kind: 'uncertain' };
    } else if (JSON.stringify(oldIds) !== JSON.stringify(newIds)) return { kind: 'uncertain' };
    return { kind: 'saved', snapshot };
  } catch {
    return { kind: 'uncertain' };
  }
}

export function moveTemplateOrder(ids: string[], index: number, delta: -1 | 1) {
  const to = index + delta;
  if (index < 0 || index >= ids.length || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

export async function writeTemplateOrder(
  folderId: string | null,
  rows: TemplateSummary[],
  templateIds: string[],
  send: typeof fetch = fetch,
): Promise<OrderResult> {
  const expectedIds = rows.map((row) => row.id);
  if (
    (folderId !== null && !isProgramUuid(folderId)) ||
    !rows.length ||
    rows.length > 100 ||
    rows.some(
      (row) => row.archivedAt !== null || row.folderId !== folderId || !isProgramUuid(row.id),
    ) ||
    new Set(expectedIds.map((id) => id.toLowerCase())).size !== rows.length ||
    templateIds.length !== rows.length ||
    new Set(templateIds).size !== rows.length ||
    templateIds.some((id) => !expectedIds.includes(id)) ||
    expectedIds.every((id, i) => id === templateIds[i])
  )
    return { kind: 'invalid' };
  const body: Body<'reorder'> = { folderId, expectedIds, templateIds };
  try {
    const response = await send(root + '/reorder', request('PATCH', body));
    if (response.status !== 200) return failure(response.status);
    const payload: unknown = await response.json();
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('data' in payload) ||
      !Array.isArray(payload.data) ||
      payload.data.length !== rows.length
    )
      return { kind: 'uncertain' };
    const confirmed: TemplateSummary[] = [];
    for (const [index, raw] of payload.data.entries()) {
      const row = parseTemplateSummary(raw);
      if (
        !row ||
        row.id !== templateIds[index] ||
        row.folderId !== folderId ||
        row.archivedAt !== null ||
        row.sortOrder !== index
      )
        return { kind: 'uncertain' };
      confirmed.push(row);
    }
    // Reorder uses only expected ID order, not content revision; concurrent
    // content edits are allowed, so never require stale titles or timestamps.
    return { kind: 'saved', rows: confirmed };
  } catch {
    return { kind: 'uncertain' };
  }
}
