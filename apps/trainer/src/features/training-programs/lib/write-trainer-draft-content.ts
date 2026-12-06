import { parseDraftContent, isDraftRevision } from '@/shared/lib/program-draft-content';
import { isProgramUuid, type DraftSchedule } from '@/shared/lib/program-draft-schedule';
import {
  collectContentChanges,
  maxContentChanges,
  sameSchedule,
  applyContentChange,
  type DraftContentBody,
} from './draft-content-changes';
import type { DraftWriteFailure } from './request-draft-schedule';

export type ContentSaveResult =
  { kind: 'saved'; revision: string; schedule: DraftSchedule } | DraftWriteFailure;

export async function writeTrainerDraftContent(
  base: DraftSchedule,
  working: DraftSchedule,
  title: string,
  revision: string | null,
  send: typeof fetch = fetch,
): Promise<ContentSaveResult> {
  const changes = collectContentChanges(base, working);
  // Reject any topology change accidentally passed into this metadata-only path.
  if (
    !isProgramUuid(base.programId) ||
    !isProgramUuid(base.id) ||
    changes.length < 1 ||
    changes.length > maxContentChanges ||
    !sameSchedule(changes.reduce(applyContentChange, base), working)
  )
    return { kind: 'invalid' };
  const path = `/backend/v1/training-programs/${base.programId}/versions/${base.id}/draft-content`;
  const options = {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { accept: 'application/json' },
  } as const;
  function failure(status: number): DraftWriteFailure {
    if (status === 401) return { kind: 'unauthenticated' };
    if (status === 403 || status === 404) return { kind: 'unavailable' };
    if (status === 409) return { kind: 'conflict' };
    if (status === 429) return { kind: 'rate_limited' };
    if (status === 400 || status === 422 || status === 413) return { kind: 'invalid' };
    return { kind: 'uncertain' };
  }
  try {
    // A structural write returns a canonical schedule but no revision. Obtain
    // a fresh token only when the complete visible baseline still matches.
    if (revision === null) {
      const read = await send(path, {
        ...options,
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (read.status !== 200) return failure(read.status);
      const snapshot = parseDraftContent(await read.json(), base.programId, base.id);
      if (!snapshot) return { kind: 'uncertain' };
      if (snapshot.title !== title || !sameSchedule(snapshot.schedule, base))
        return { kind: 'conflict' };
      revision = snapshot.revision;
    }
    if (!isDraftRevision(revision)) return { kind: 'invalid' };
    const body: DraftContentBody = { expectedRevision: revision, changes };
    const response = await send(path, {
      ...options,
      method: 'PATCH',
      signal: AbortSignal.timeout(12000),
      headers: { ...options.headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.status !== 200) return failure(response.status);
    const snapshot = parseDraftContent(await response.json(), base.programId, base.id);
    if (
      !snapshot ||
      snapshot.title !== title ||
      snapshot.revision === revision ||
      !sameSchedule(snapshot.schedule, working)
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', revision: snapshot.revision, schedule: snapshot.schedule };
  } catch {
    return { kind: 'uncertain' };
  }
}
