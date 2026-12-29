import type { operations } from '@ovranto/api-client';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { isDraftRevision } from '@/shared/lib/program-draft-content';
import { parseShare, type TemplateShare, type ShareClient } from '@/shared/lib/template-share';

type GrantBody =
  operations['TemplateSharesController_grant_v1']['requestBody']['content']['application/json'];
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
export type ShareWriteResult = { kind: 'saved'; receipt: TemplateShare } | Failure;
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
function request(method: string, body?: GrantBody): RequestInit {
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
const path = '/backend/v1/template-shares';
export async function grantTemplateShare(
  trainerId: string,
  templateId: string,
  revision: string,
  client: ShareClient,
  send: typeof fetch = fetch,
): Promise<ShareWriteResult> {
  if (
    ![trainerId, templateId, client.id, client.athleteId].every(isProgramUuid) ||
    trainerId.toLowerCase() === client.athleteId.toLowerCase() ||
    !isDraftRevision(revision)
  )
    return { kind: 'invalid' };
  const body: GrantBody = { templateId, relationshipId: client.id, expectedRevision: revision };
  try {
    const response = await send(path, request('POST', body));
    if (response.status !== 201) return failure(response.status);
    const receipt = parseShare(await response.json());
    if (
      !receipt ||
      receipt.trainerId !== trainerId ||
      receipt.athleteId !== client.athleteId ||
      receipt.relationshipId !== client.id ||
      receipt.templateId !== templateId ||
      receipt.revision !== revision ||
      receipt.revokedAt !== null
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', receipt };
  } catch {
    return { kind: 'uncertain' };
  }
}
export async function revokeTemplateShare(
  trainerId: string,
  original: TemplateShare,
  send: typeof fetch = fetch,
): Promise<ShareWriteResult> {
  if (
    !isProgramUuid(trainerId) ||
    !parseShare(original) ||
    original.trainerId !== trainerId ||
    original.revokedAt !== null
  )
    return { kind: 'invalid' };
  try {
    const response = await send(path + '/' + original.id, request('DELETE'));
    if (response.status !== 200) return failure(response.status);
    const receipt = parseShare(await response.json());
    if (
      !receipt ||
      receipt.revokedAt === null ||
      (
        [
          'id',
          'trainerId',
          'athleteId',
          'relationshipId',
          'templateId',
          'revision',
          'grantedAt',
        ] as const
      ).some((key) => receipt[key] !== original[key])
    )
      return { kind: 'uncertain' };
    return { kind: 'saved', receipt };
  } catch {
    return { kind: 'uncertain' };
  }
}
