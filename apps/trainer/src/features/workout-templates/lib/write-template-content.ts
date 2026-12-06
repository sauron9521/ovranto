import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { isDraftRevision } from '@/shared/lib/program-draft-content';
import {
  parseTemplateSnapshot,
  sameTemplateContent,
  templateContent,
  type TemplateDraft,
  type TemplateSnapshot,
  type TemplateBody,
} from '@/shared/lib/template-editor';

export type TemplateSaveResult =
  | { kind: 'saved'; snapshot: TemplateSnapshot }
  | {
      kind:
        | 'invalid'
        | 'conflict'
        | 'unauthenticated'
        | 'forbidden'
        | 'not_found'
        | 'rate_limited'
        | 'uncertain';
    };
export async function writeTemplateContent(
  draft: TemplateDraft,
  folderId: string | null,
  base: TemplateSnapshot | null,
  send: typeof fetch = fetch,
): Promise<TemplateSaveResult> {
  const content = templateContent(draft);
  if (
    !content ||
    (folderId !== null && !isProgramUuid(folderId)) ||
    (base &&
      (!isProgramUuid(base.summary.id) ||
        base.summary.archivedAt !== null ||
        base.summary.folderId !== folderId ||
        !isDraftRevision(base.revision) ||
        sameTemplateContent(content, templateContent(base.draft))))
  )
    return { kind: 'invalid' };
  const body = base
    ? { ...content, expectedRevision: base.revision }
    : ({ ...content, folderId } satisfies TemplateBody);
  const path = '/backend/v1/workout-templates' + (base ? '/' + base.summary.id : '');
  try {
    const response = await send(path, {
      method: base ? 'PATCH' : 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    const status = response.status;
    if (status === 401) return { kind: 'unauthenticated' };
    if (status === 403) return { kind: 'forbidden' };
    if (status === 404) return { kind: 'not_found' };
    if (status === 409) return { kind: 'conflict' };
    if (status === 429) return { kind: 'rate_limited' };
    if ([400, 413, 422].includes(status)) return { kind: 'invalid' };
    if (status !== (base ? 200 : 201)) return { kind: 'uncertain' };
    const snapshot = parseTemplateSnapshot(await response.json(), base?.summary.id);
    if (
      !snapshot ||
      snapshot.summary.archivedAt ||
      snapshot.summary.folderId !== folderId ||
      (base && snapshot.revision === base.revision) ||
      !sameTemplateContent(content, templateContent(snapshot.draft))
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', snapshot };
  } catch {
    return { kind: 'uncertain' };
  }
}
