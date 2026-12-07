import { getApiUpstreamOrigin, readConfiguredApiOrigin } from '@shared/api/upstream.mjs';
import { parseReceivedShares, parseReceivedTemplate, uuid } from '../lib/received-template';

type Failure = { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };
function failure(status: number): Failure {
  return {
    kind:
      status === 401
        ? 'unauthenticated'
        : status === 403
          ? 'forbidden'
          : status === 404
            ? 'not_found'
            : 'unavailable',
  };
}
async function read(cookie: string, path: string, origin: string | undefined, send: typeof fetch) {
  return send(
    (origin ?? getApiUpstreamOrigin(readConfiguredApiOrigin())) + '/v1/template-shares' + path,
    {
      headers: { cookie, accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    },
  );
}
export async function loadReceivedShares(
  cookie: string,
  actorId: string,
  page: number,
  origin?: string,
  send: typeof fetch = fetch,
) {
  if (!cookie) return { kind: 'unauthenticated' } as const;
  if (!uuid.safeParse(actorId).success || !Number.isSafeInteger(page) || page < 1 || page > 10000)
    return { kind: 'unavailable' } as const;
  try {
    const response = await read(
      cookie,
      '?direction=received&page=' + page + '&limit=20',
      origin,
      send,
    );
    if (response.status !== 200) return failure(response.status);
    const data = parseReceivedShares(await response.json(), actorId, page);
    return data ? { kind: 'ready' as const, ...data } : { kind: 'unavailable' as const };
  } catch {
    return { kind: 'unavailable' } as const;
  }
}
export async function loadReceivedTemplate(
  cookie: string,
  id: string,
  origin?: string,
  send: typeof fetch = fetch,
) {
  if (!cookie) return { kind: 'unauthenticated' } as const;
  if (!uuid.safeParse(id).success) return { kind: 'not_found' } as const;
  try {
    const response = await read(cookie, '/' + id + '/content', origin, send);
    if (response.status !== 200) return failure(response.status);
    const data = parseReceivedTemplate(await response.json(), id);
    return data ? { kind: 'ready' as const, content: data } : { kind: 'unavailable' as const };
  } catch {
    return { kind: 'unavailable' } as const;
  }
}
