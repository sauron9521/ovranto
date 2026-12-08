import {
  draftFromSnapshot,
  templateContent,
  sameContent,
  canEditTemplate,
  type TemplateDraft,
} from '../lib/own-template-editor';
import { parseOwnSnapshot, type OwnSnapshot } from '../lib/own-template';
import { uuid } from '../lib/received-template';
export type TemplateWriteResult =
  | { kind: 'saved'; snapshot: OwnSnapshot }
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
export async function writeOwnTemplate(
  draft: TemplateDraft,
  folderId: string | null,
  base: OwnSnapshot | null,
  send: typeof fetch = fetch,
): Promise<TemplateWriteResult> {
  const content = templateContent(draft);
  if (
    !content ||
    !canEditTemplate(base, folderId) ||
    (base && sameContent(content, templateContent(draftFromSnapshot(base))))
  )
    return { kind: 'invalid' };
  const body = base ? { ...content, expectedRevision: base.revision } : { ...content, folderId };
  try {
    const response = await send(
      '/backend/v1/workout-templates' + (base ? '/' + base.template.id : ''),
      {
        method: base ? 'PATCH' : 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      },
    );
    const status = response.status;
    if (status !== (base ? 200 : 201))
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
    const value = (await response.json()) as { template?: { id?: unknown } } | null;
    const id = base?.template.id ?? value?.template?.id;
    if (!uuid.safeParse(id).success) return { kind: 'uncertain' };
    const snapshot = parseOwnSnapshot(value, id as string);
    if (
      !snapshot ||
      snapshot.template.archivedAt !== null ||
      snapshot.template.folderId !== folderId ||
      (base && snapshot.revision === base.revision) ||
      !sameContent(content, templateContent(draftFromSnapshot(snapshot)))
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', snapshot };
  } catch {
    return { kind: 'uncertain' };
  }
}
