import { createGymApiClient } from '@ovranto/api-client';

import { getTrainerApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';

/** Trusted, uncached server-side API transport for Trainer read models. */
export function createTrainerServerApiClient(
  cookieHeader: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
) {
  const origin = getTrainerApiOrigin(configuredOrigin ?? readConfiguredApiOrigin());
  return createGymApiClient({
    baseUrl: origin,
    credentials: 'omit',
    headers: { cookie: cookieHeader, accept: 'application/json' },
    fetch: async (input) => {
      const request = new Request(input);
      // Never forward the host-only cookie to a different HTTP origin.
      if (new URL(request.url).origin !== origin) {
        throw new Error('Untrusted Trainer API destination');
      }
      return send(
        new Request(request, {
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        }),
      );
    },
  });
}

/** Older Nest APIs identify unsupported routes separately from missing resources. */
export function isMissingTrainerReadRoute(
  result: { response: Response; error?: unknown },
  path: string,
): boolean {
  const { error } = result;
  if (result.response.status !== 404 || typeof error !== 'object' || error === null) return false;
  if (!('message' in error) || typeof error.message !== 'string') return false;

  const missingRoute = 'Cannot GET ' + path;
  return error.message === missingRoute || error.message.startsWith(missingRoute + '?');
}

const ACCOUNT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Resolve an independent account identity. The optional UUID must originate
 * only from the current render's trusted same-cookie capability response.
 * Never accept a resource owner, browser input or cached prior render as it.
 * Only an absent capability UUID invokes the uncached legacy identity read.
 */
export async function readTrainerAccount(
  api: ReturnType<typeof createTrainerServerApiClient>,
  verifiedAccountId?: string,
): Promise<
  { kind: 'ready'; id: string } | { kind: 'unauthenticated' | 'forbidden' | 'unavailable' }
> {
  if (verifiedAccountId !== undefined)
    return typeof verifiedAccountId === 'string' && ACCOUNT_UUID.test(verifiedAccountId)
      ? { kind: 'ready', id: verifiedAccountId }
      : { kind: 'unavailable' };

  let result = await api.GET('/v1/users/me');
  if (isMissingTrainerReadRoute(result, '/v1/users/me')) {
    result = await api.GET('/users/me');
  }
  if (result.response.status === 401) return { kind: 'unauthenticated' };
  if (result.response.status === 403) return { kind: 'forbidden' };
  const id = result.data?.id;
  if (result.response.status !== 200 || typeof id !== 'string' || !ACCOUNT_UUID.test(id))
    return { kind: 'unavailable' };
  return { kind: 'ready', id };
}
