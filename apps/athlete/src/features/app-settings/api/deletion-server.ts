import type { operations } from '@ovranto/api-client';

import { verifyServerSession } from '@shared/api/server-session';
import { getApiUpstreamOrigin, readConfiguredApiOrigin } from '@shared/api/upstream.mjs';
import { parseDeletionStatus, type DeletionStatus } from './deletion-receipt';

type Submission =
  operations['AccountDeletionRequestsController_submit_v1']['requestBody']['content']['application/json'];

type Operation =
  { kind: 'read' } | { kind: 'submit'; password: string; confirmed: boolean; origin: string };

const path = '/v1/users/me/account-deletion-request';

function isOrigin(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}

/** Use the same incoming cookie snapshot for owner verification and the request.
 * The expected UI account is a mismatch fence, never an authorization source.
 * No password or receipt is cached, and a POST is never retried or downgraded.
 */
export async function requestDeletionStatus(
  cookie: string,
  expectedOwner: string,
  operation: Operation,
  upstream?: string,
  send: typeof fetch = fetch,
): Promise<DeletionStatus> {
  if (
    operation.kind === 'submit' &&
    (operation.confirmed !== true ||
      typeof operation.password !== 'string' ||
      !operation.password.trim() ||
      !isOrigin(operation.origin))
  ) {
    return { kind: 'forbidden' };
  }
  try {
    const apiOrigin = upstream ?? getApiUpstreamOrigin(readConfiguredApiOrigin());
    const session = await verifyServerSession(cookie, apiOrigin, send);
    if (session.kind !== 'authenticated') return { kind: session.kind };
    if (session.user.id !== expectedOwner) return { kind: 'scopeChanged' };

    const write = operation.kind === 'submit';
    const body: Submission | undefined = write
      ? { confirm: true, password: operation.password }
      : undefined;
    const response = await send(apiOrigin + path, {
      method: write ? 'POST' : 'GET',
      headers: {
        cookie,
        accept: 'application/json',
        ...(write ? { origin: operation.origin, 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    switch (response.status) {
      case 200:
        return parseDeletionStatus(await response.json(), write);
      case 401:
        return { kind: 'unauthenticated' };
      case 403:
        return { kind: 'forbidden' };
      case 429:
        return { kind: 'rateLimited' };
      default:
        return { kind: 'unavailable' };
    }
  } catch {
    // An uncertain write may have committed. The UI must read the status before retrying.
    return { kind: 'unavailable' };
  }
}
