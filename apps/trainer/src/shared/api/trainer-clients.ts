import { createTrainerServerApiClient, isMissingTrainerReadRoute } from './trainer-server-api';

const CLIENTS_PER_PAGE = 8;
const MAX_CLIENT_PAGE = 10_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function matchesUuid(value: unknown, expected: string): boolean {
  return isUuid(value) && value.toLowerCase() === expected.toLowerCase();
}

export type TrainerClientsResult =
  | {
      kind: 'ready';
      trainerId: string;
      clients: { id: string; athleteId: string; email: string }[];
      page: number;
      total: number;
      totalPages: number;
    }
  | { kind: 'unauthenticated' | 'forbidden' | 'unavailable' };

/** Strict and bounded server input; never interpolate arbitrary query strings. */
export function parseTrainerClientsPage(value: string | string[] | undefined): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,4}$/.test(value)) return 1;
  const page = Number(value);
  return page <= MAX_CLIENT_PAGE ? page : 1;
}

/**
 * Queries only active, trainer-owned relationships. API scope must filter
 * BEFORE PostgreSQL LIMIT/OFFSET/COUNT: a dual-capability user may also be
 * somebody else's athlete. No SSR user-supplied origins or credentials.
 */
export async function loadTrainerClients(
  cookieHeader: string,
  page: number,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<TrainerClientsResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_CLIENT_PAGE) {
    return { kind: 'unavailable' };
  }

  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    // The authenticated account is an independent fence, not an identity
    // inferred from the relationship rows themselves. API permissions remain authoritative.
    let me = await api.GET('/v1/users/me');
    if (isMissingTrainerReadRoute(me, '/v1/users/me')) {
      me = await api.GET('/users/me');
    }
    if (me.response.status === 401) return { kind: 'unauthenticated' };
    if (me.response.status === 403) return { kind: 'forbidden' };
    const trainerId = me.data?.id;
    if (me.response.status !== 200 || !isUuid(trainerId)) return { kind: 'unavailable' };

    const options = {
      params: { query: { page, limit: CLIENTS_PER_PAGE, status: 'ACTIVE', scope: 'trainer' } },
    } as const;
    let response = await api.GET('/v1/trainer-athletes', options);
    if (isMissingTrainerReadRoute(response, '/v1/trainer-athletes')) {
      response = await api.GET('/trainer-athletes', options);
    }

    if (response.response.status === 401) return { kind: 'unauthenticated' };
    if (response.response.status === 403) return { kind: 'forbidden' };
    if (response.response.status !== 200 || !response.data) return { kind: 'unavailable' };

    const { data, meta } = response.data;
    const skip = (page - 1) * CLIENTS_PER_PAGE;
    if (
      !Array.isArray(data) ||
      data.length > CLIENTS_PER_PAGE ||
      !meta ||
      !Number.isSafeInteger(meta.total) ||
      meta.total < 0 ||
      meta.totalPages !== Math.ceil(meta.total / CLIENTS_PER_PAGE) ||
      meta.take !== CLIENTS_PER_PAGE ||
      meta.skip !== skip ||
      data.length > Math.max(0, meta.total - skip)
    ) {
      return { kind: 'unavailable' };
    }

    const clients: { id: string; athleteId: string; email: string }[] = [];
    const ids = new Set<string>();
    const athleteIds = new Set<string>();
    for (const item of data) {
      if (
        item?.status !== 'ACTIVE' ||
        !isUuid(item.id) ||
        ids.has(item.id.toLowerCase()) ||
        !matchesUuid(item.trainerId, trainerId) ||
        !matchesUuid(item.trainer?.id, trainerId) ||
        !isUuid(item.athleteId) ||
        matchesUuid(item.athleteId, trainerId) ||
        athleteIds.has(item.athleteId.toLowerCase()) ||
        !item.athlete ||
        !matchesUuid(item.athlete.id, item.athleteId) ||
        !('email' in item.athlete) ||
        typeof item.athlete.email !== 'string' ||
        item.athlete.email.length > 320 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.athlete.email)
      ) {
        return { kind: 'unavailable' };
      }
      ids.add(item.id.toLowerCase());
      athleteIds.add(item.athleteId.toLowerCase());
      clients.push({ id: item.id, athleteId: item.athleteId, email: item.athlete.email });
    }

    return {
      kind: 'ready',
      trainerId,
      clients,
      page,
      total: meta.total,
      totalPages: meta.totalPages,
    };
  } catch {
    // API outage, malformed JSON, unexpected redirects and unsafe config never
    // render stale athlete details or expose the upstream/cookie in the UI.
    return { kind: 'unavailable' };
  }
}
