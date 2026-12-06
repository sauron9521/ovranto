import type { operations } from '@ovranto/api-client';
import { isDraftRevision } from '@/shared/lib/program-draft-content';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { parseVersionPreview, summarizeDraftPreview } from '@/shared/lib/program-draft-preview';
import { parseProgramVersion } from '@/shared/lib/program-version';
import type { DraftWriteFailure } from './request-draft-schedule';

export type LifecycleIntent = {
  programId: string;
  versionId: string;
  version: number;
} & ({ kind: 'publish'; expectedRevision: string } | { kind: 'next_draft' });
export type LifecycleResult =
  { kind: 'saved'; versionId: string; version: number } | DraftWriteFailure;

export async function writeProgramLifecycle(
  intent: LifecycleIntent,
  send: typeof fetch = fetch,
): Promise<LifecycleResult> {
  if (
    !isProgramUuid(intent.programId) ||
    !isProgramUuid(intent.versionId) ||
    !Number.isSafeInteger(intent.version) ||
    intent.version < 1 ||
    intent.version > 2147483647
  )
    return { kind: 'invalid' };
  const publish = intent.kind === 'publish';
  if (publish && !isDraftRevision(intent.expectedRevision)) return { kind: 'invalid' };
  const body:
    | operations['TrainingProgramVersionsController_publishReviewedVersion_v1']['requestBody']['content']['application/json']
    | undefined = publish ? { expectedRevision: intent.expectedRevision } : undefined;
  const path =
    '/backend/v1/training-programs/' +
    intent.programId +
    '/versions/' +
    (publish ? intent.versionId + '/publish-reviewed' : 'drafts');
  try {
    const response = await send(path, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403 || response.status === 404) return { kind: 'unavailable' };
    if (response.status === 409) return { kind: 'conflict' };
    if (response.status === 400 || response.status === 422) return { kind: 'invalid' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if (response.status !== (publish ? 200 : 201)) return { kind: 'uncertain' };
    const payload: unknown = await response.json();
    const row = parseProgramVersion(payload, intent.programId);
    if (
      !row ||
      row.status !== (publish ? 'PUBLISHED' : 'DRAFT') ||
      row.version !== intent.version + (publish ? 0 : 1) ||
      (publish
        ? row.id !== intent.versionId
        : row.id.toLowerCase() === intent.versionId.toLowerCase())
    )
      return { kind: 'uncertain' };
    const preview = parseVersionPreview(payload, intent.programId, row.id, row.status);
    if (!preview || (publish && summarizeDraftPreview(preview).issues.length))
      return { kind: 'uncertain' };
    return { kind: 'saved', versionId: row.id, version: row.version };
  } catch {
    return { kind: 'uncertain' };
  }
}
