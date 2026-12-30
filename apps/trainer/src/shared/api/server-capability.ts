import { readCompatibleFetchRoute } from '@ovranto/api-client';

import { getTrainerApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';

export type TrainerAccess =
  | { kind: 'allowed'; accountId?: string }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden' }
  | { kind: 'unavailable' };

type AccountCapabilities = {
  athlete: boolean;
  trainer: boolean;
  admin: boolean;
};

function isCapabilities(value: unknown): value is AccountCapabilities {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const grants = value as Record<string, unknown>;
  return (
    typeof grants.athlete === 'boolean' &&
    typeof grants.trainer === 'boolean' &&
    typeof grants.admin === 'boolean'
  );
}

/**
 * Trainer Web can render protected content only with a current, persisted
 * trainer grant. The API remains authoritative for data access and mutations.
 * Never derive the upstream from Host, Origin, query parameters or cookies.
 */
export async function verifyTrainerAccess(
  cookieHeader: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<TrainerAccess> {
  if (!cookieHeader) return { kind: 'unauthenticated' };

  try {
    const upstream = getTrainerApiOrigin(configuredOrigin ?? readConfiguredApiOrigin());
    const path = '/v1/users/me/capabilities';
    const signal = AbortSignal.timeout(5000);
    const response = await readCompatibleFetchRoute(path, signal, (versioned) =>
      send(upstream + (versioned ? path : '/users/me/capabilities'), {
        headers: { cookie: cookieHeader, accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal,
      }),
    );

    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status !== 200) return { kind: 'unavailable' };

    const capabilities: unknown = await response.json();
    if (!isCapabilities(capabilities)) return { kind: 'unavailable' };
    if (capabilities.admin || !capabilities.trainer) return { kind: 'forbidden' };

    // Newer APIs bind the fresh grants to the authenticated account. Older
    // servers omit this header; callers needing identity must then read /me.
    const accountId = response.headers.get('x-ovranto-account-id');
    if (accountId === null) return { kind: 'allowed' };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId))
      return { kind: 'unavailable' };
    return { kind: 'allowed', accountId };
  } catch {
    // Fail closed for untrusted responses, redirects, timeouts or API outages.
    // Never expose the cookie value or upstream errors in the client response.
    return { kind: 'unavailable' };
  }
}
