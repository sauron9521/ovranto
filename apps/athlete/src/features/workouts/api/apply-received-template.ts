import type { operations } from '@ovranto/api-client';
import { uuid, revision } from '../lib/received-template';

type SharedBody =
  operations['WorkoutsController_createFromSharedTemplate_v1']['requestBody']['content']['application/json'];
export type ApplyResult =
  | { kind: 'saved'; id: string }
  | {
      kind:
        | 'invalid'
        | 'unauthenticated'
        | 'forbidden'
        | 'not_found'
        | 'conflict'
        | 'rate_limited'
        | 'uncertain';
    };
export function applicationStorageKey(actorId: string, shareId: string, rev: string) {
  return 'ovranto:received-template:v1:' + actorId + ':' + shareId + ':' + rev;
}
// Retain only a random key for the exact account/share/revision intent.
// No content, credentials or request body is stored.
export function prepareApplicationKey(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  storageKey: string,
) {
  const existing = storage.getItem(storageKey);
  if (existing !== null) {
    if (!uuid.safeParse(existing).success) throw new Error('Invalid pending application');
    return existing;
  }
  const key = crypto.randomUUID();
  storage.setItem(storageKey, key);
  return key;
}
export function ownApplicationStorageKey(actorId: string, templateId: string, rev: string) {
  return 'ovranto:own-template:v1:' + actorId + ':' + templateId + ':' + rev;
}
type OwnBody =
  operations['WorkoutsController_createFromTemplate_v1']['requestBody']['content']['application/json'];
export function applyReceivedTemplate(
  actorId: string,
  shareId: string,
  expectedRevision: string,
  key: string,
  send: typeof fetch = fetch,
) {
  return applyTemplate(actorId, { shareId, expectedRevision }, key, send);
}
export function applyOwnTemplate(
  actorId: string,
  templateId: string,
  expectedRevision: string,
  key: string,
  send: typeof fetch = fetch,
) {
  return applyTemplate(actorId, { templateId, expectedRevision }, key, send);
}
async function applyTemplate(
  actorId: string,
  body: SharedBody | OwnBody,
  key: string,
  send: typeof fetch,
): Promise<ApplyResult> {
  const id = 'shareId' in body ? body.shareId : body.templateId;
  const expectedRevision = body.expectedRevision;
  if (
    ![actorId, id, key].every((value) => uuid.safeParse(value).success) ||
    !revision.safeParse(expectedRevision).success
  )
    return { kind: 'invalid' };
  try {
    const response = await send(
      'shareId' in body
        ? '/backend/v1/workouts/from-shared-template'
        : '/backend/v1/workouts/from-template',
      {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      },
    );
    const status = response.status;
    if (status !== 201)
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
    const row = (await response.json()) as Record<string, unknown> | null;
    // A keyed replay returns the current owned Workout, not frozen response
    // bytes. It may have been edited or started since the first commit.
    if (
      !row ||
      !uuid.safeParse(row.id).success ||
      row.athleteId !== actorId ||
      row.createdById !== actorId ||
      row.programAssignmentId !== null ||
      row.programWorkoutId !== null ||
      !['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(String(row.status))
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', id: row.id as string };
  } catch {
    return { kind: 'uncertain' };
  }
}
