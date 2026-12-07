import type { operations } from '@ovranto/api-client';
import { uuid, revision } from '../lib/received-template';
import {
  parseOwnSnapshot,
  summarySchema,
  type OwnSnapshot,
  type OwnSummary,
} from '../lib/own-template';

type Body<K extends 'clone' | 'move' | 'reorder'> =
  operations[`WorkoutTemplatesController_${K}_v1`]['requestBody']['content']['application/json'];
export type LifecycleIntent =
  | { kind: 'clone'; title: string; folderId: string | null }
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
export type LifecycleResult = { kind: 'saved'; snapshot: OwnSnapshot } | Failure;
export type OrderResult = { kind: 'saved'; rows: OwnSummary[] } | Failure;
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
function prescription(row: OwnSnapshot['template']) {
  return {
    title: row.title,
    notes: row.notes,
    exercises: row.exercises.map(({ id: _id, sets, ...ex }) => ({
      ...ex,
      sets: sets.map(({ id: _setId, ...set }) => set),
    })),
  };
}
function children(row: OwnSnapshot['template']) {
  return row.exercises
    .flatMap((ex) => [ex.id, ...ex.sets.map((set) => set.id)])
    .map((id) => id.toLowerCase());
}
export async function writeOwnLifecycle(
  base: OwnSnapshot,
  intent: LifecycleIntent,
  send: typeof fetch = fetch,
): Promise<LifecycleResult> {
  const source = parseOwnSnapshot(base, base.template.id);
  if (
    !source ||
    source.template.archivedAt !== null ||
    !revision.safeParse(source.revision).success
  )
    return { kind: 'invalid' };
  const { template } = source;
  const folderId = intent.kind === 'archive' ? template.folderId : intent.folderId;
  if (
    (folderId !== null && !uuid.safeParse(folderId).success) ||
    (intent.kind === 'move' && folderId === template.folderId)
  )
    return { kind: 'invalid' };
  const title = intent.kind === 'clone' ? intent.title.trim() : template.title;
  if (title.length < 2 || title.length > 120) return { kind: 'invalid' };
  const path = root + '/' + template.id;
  const url =
    intent.kind === 'archive'
      ? path + '?' + new URLSearchParams({ expectedRevision: source.revision })
      : path + '/' + intent.kind;
  const body =
    intent.kind === 'clone'
      ? ({ expectedRevision: source.revision, folderId, title } satisfies Body<'clone'>)
      : intent.kind === 'move'
        ? ({ expectedRevision: source.revision, folderId } satisfies Body<'move'>)
        : undefined;
  try {
    const response = await send(
      url,
      request(intent.kind === 'clone' ? 'POST' : intent.kind === 'move' ? 'PATCH' : 'DELETE', body),
    );
    if (response.status !== (intent.kind === 'clone' ? 201 : 200)) return failure(response.status);
    const raw = (await response.json()) as { template?: { id?: unknown } } | null;
    const id = intent.kind === 'clone' ? raw?.template?.id : template.id;
    if (!uuid.safeParse(id).success) return { kind: 'uncertain' };
    const snapshot = parseOwnSnapshot(raw, id as string);
    if (
      !snapshot ||
      snapshot.revision === source.revision ||
      snapshot.template.folderId !== folderId ||
      (snapshot.template.archivedAt !== null) !== (intent.kind === 'archive') ||
      JSON.stringify(prescription({ ...template, title })) !==
        JSON.stringify(prescription(snapshot.template))
    )
      return { kind: 'uncertain' };
    const oldIds = [template.id.toLowerCase(), ...children(template)],
      nextIds = [snapshot.template.id.toLowerCase(), ...children(snapshot.template)];
    if (new Set(nextIds).size !== nextIds.length) return { kind: 'uncertain' };
    if (
      intent.kind === 'clone'
        ? nextIds.some((id) => oldIds.includes(id))
        : JSON.stringify(oldIds) !== JSON.stringify(nextIds)
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', snapshot };
  } catch {
    return { kind: 'uncertain' };
  }
}
export async function writeOwnTemplateOrder(
  folderId: string | null,
  rows: OwnSummary[],
  templateIds: string[],
  send: typeof fetch = fetch,
): Promise<OrderResult> {
  const expectedIds = rows.map((row) => row.id);
  if (
    (folderId !== null && !uuid.safeParse(folderId).success) ||
    !rows.length ||
    rows.length > 100 ||
    rows.some(
      (row) =>
        !summarySchema.safeParse(row).success ||
        row.archivedAt !== null ||
        row.folderId !== folderId,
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
    const raw = (await response.json()) as { data?: unknown } | null;
    if (!raw || !Array.isArray(raw.data) || raw.data.length !== rows.length)
      return { kind: 'uncertain' };
    const confirmed: OwnSummary[] = [];
    for (const [i, value] of raw.data.entries()) {
      const parsed = summarySchema.safeParse(value);
      if (
        !parsed.success ||
        parsed.data.id !== templateIds[i] ||
        parsed.data.folderId !== folderId ||
        parsed.data.archivedAt !== null ||
        parsed.data.sortOrder !== i
      )
        return { kind: 'uncertain' };
      confirmed.push(parsed.data);
    }
    return { kind: 'saved', rows: confirmed };
  } catch {
    return { kind: 'uncertain' };
  }
}
