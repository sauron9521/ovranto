import {
  isChangedTemplateOrder,
  sendTemplateLifecycle,
  sendTemplateOrder,
  type LifecycleFailure as Failure,
  type LifecycleIntent,
} from '@ovranto/api-client/template-lifecycle';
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

export type { LifecycleIntent } from '@ovranto/api-client/template-lifecycle';
export type LifecycleResult = { kind: 'saved'; snapshot: TemplateSnapshot } | Failure;
export type OrderResult = { kind: 'saved'; rows: TemplateSummary[] } | Failure;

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
  try {
    const response = await sendTemplateLifecycle(
      send,
      summary.id,
      revision,
      intent.kind === 'clone' ? { kind: 'clone', folderId, title } : intent,
    );
    if (response.kind !== 'response') return response;
    const snapshot = parseTemplateSnapshot(
      response.payload,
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
    !isChangedTemplateOrder(expectedIds, templateIds)
  )
    return { kind: 'invalid' };
  try {
    const response = await sendTemplateOrder(send, { folderId, expectedIds, templateIds });
    if (response.kind !== 'response') return response;
    const payload: unknown = response.payload;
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
