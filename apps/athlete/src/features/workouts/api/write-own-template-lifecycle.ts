import {
  isChangedTemplateOrder,
  sendTemplateLifecycle,
  sendTemplateOrder,
  type LifecycleFailure as Failure,
  type LifecycleIntent,
} from '@ovranto/api-client/template-lifecycle';
import { uuid, revision } from '../lib/received-template';
import {
  parseOwnSnapshot,
  summarySchema,
  type OwnSnapshot,
  type OwnSummary,
} from '../lib/own-template';

export type { LifecycleIntent } from '@ovranto/api-client/template-lifecycle';
export type LifecycleResult = { kind: 'saved'; snapshot: OwnSnapshot } | Failure;
export type OrderResult = { kind: 'saved'; rows: OwnSummary[] } | Failure;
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
  try {
    const response = await sendTemplateLifecycle(
      send,
      template.id,
      source.revision,
      intent.kind === 'clone' ? { kind: 'clone', folderId, title } : intent,
    );
    if (response.kind !== 'response') return response;
    const raw = response.payload as { template?: { id?: unknown } } | null;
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
    !isChangedTemplateOrder(expectedIds, templateIds)
  )
    return { kind: 'invalid' };
  try {
    const response = await sendTemplateOrder(send, { folderId, expectedIds, templateIds });
    if (response.kind !== 'response') return response;
    const raw = response.payload as { data?: unknown } | null;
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
