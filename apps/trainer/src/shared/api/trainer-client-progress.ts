import { parseInstant, rollingDaysStart } from '@ovranto/datetime';
import {
  createTrainerServerApiClient,
  isMissingTrainerReadRoute,
  readTrainerAccount,
} from './trainer-server-api';

const RELATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TrainerClientProgressResult =
  | {
      kind: 'ready';
      clientEmail: string;
      trainerId: string;
      athleteId: string;
      asOf: string;
      windowStart: string;
      activeProgramAssignments: number;
      completedProgramWorkouts30d: number;
    }
  | { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };

function isValidCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Server-only, read-only client details. The scoped progress endpoint authorizes
 * the current trainer + ACTIVE relationship before we request identity metadata.
 * This projection alone is not an independent account identity check. Callers
 * must bind it to a verified account before rendering (the program chooser
 * and assignment choice already do this in their own loaders).
 * Never use GET /workouts: that endpoint is intentionally athlete-owned.
 */
export async function loadTrainerClientProgress(
  cookieHeader: string,
  relationId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<TrainerClientProgressResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!RELATION_ID_RE.test(relationId)) return { kind: 'not_found' };

  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const progressOptions = { params: { path: { relationId } } };
    let progress = await api.GET(
      '/v1/trainer-dashboard/clients/{relationId}/progress',
      progressOptions,
    );
    if (
      isMissingTrainerReadRoute(progress, `/v1/trainer-dashboard/clients/${relationId}/progress`)
    ) {
      progress = await api.GET('/trainer-dashboard/clients/{relationId}/progress', progressOptions);
    }

    if (progress.response.status === 401) return { kind: 'unauthenticated' };
    if (progress.response.status === 403) return { kind: 'forbidden' };
    if (progress.response.status === 404) return { kind: 'not_found' };
    if (progress.response.status !== 200 || !progress.data) return { kind: 'unavailable' };

    const { asOf, windowStart, activeProgramAssignments, completedProgramWorkouts30d } =
      progress.data;
    const end = parseInstant(asOf);
    const start = parseInstant(windowStart);
    if (
      typeof asOf !== 'string' ||
      typeof windowStart !== 'string' ||
      !end ||
      !start ||
      rollingDaysStart(end, 30).getTime() !== start.getTime() ||
      !isValidCount(activeProgramAssignments) ||
      !isValidCount(completedProgramWorkouts30d)
    ) {
      return { kind: 'unavailable' };
    }

    // Only fetch identifying fields after the strict progress permission check.
    // The second endpoint can independently deny access if moderation happened.
    const relationOptions = { params: { path: { id: relationId } } };
    let relation = await api.GET('/v1/trainer-athletes/{id}', relationOptions);
    if (isMissingTrainerReadRoute(relation, `/v1/trainer-athletes/${relationId}`)) {
      relation = await api.GET('/trainer-athletes/{id}', relationOptions);
    }
    if (relation.response.status === 401) return { kind: 'unauthenticated' };
    if (relation.response.status === 403) return { kind: 'forbidden' };
    if (relation.response.status === 404) return { kind: 'not_found' };
    if (relation.response.status !== 200 || !relation.data) return { kind: 'unavailable' };

    const data = relation.data;
    if (
      typeof data.id !== 'string' ||
      data.id.toLowerCase() !== relationId.toLowerCase() ||
      data.status !== 'ACTIVE' ||
      !RELATION_ID_RE.test(data.trainerId) ||
      !RELATION_ID_RE.test(data.athleteId) ||
      data.trainerId === data.athleteId ||
      data.trainer?.id !== data.trainerId ||
      !data.athlete ||
      data.athlete.id !== data.athleteId ||
      !('email' in data.athlete) ||
      typeof data.athlete.email !== 'string' ||
      data.athlete.email.length > 320 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.athlete.email)
    ) {
      // Historical/redacted or mismatched identities must not be displayed.
      return { kind: 'not_found' };
    }

    return {
      kind: 'ready',
      clientEmail: data.athlete.email,
      trainerId: data.trainerId,
      athleteId: data.athleteId,
      asOf,
      windowStart,
      activeProgramAssignments,
      completedProgramWorkouts30d,
    };
  } catch {
    // Never emit upstream details, session cookies or partially loaded private data.
    return { kind: 'unavailable' };
  }
}

/**
 * Require one fresh same-cookie identity before loading the scoped projection.
 * The optional identity must come only from the current server-side capability
 * check for this cookie; legacy APIs require a separate /me read.
 * Never use a resource owner, browser input or previous render as that identity.
 */
export async function loadVerifiedTrainerClientProgress(
  cookieHeader: string,
  relationId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<TrainerClientProgressResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!RELATION_ID_RE.test(relationId)) return { kind: 'not_found' };

  try {
    if (verifiedAccountId !== undefined && !RELATION_ID_RE.test(verifiedAccountId))
      return { kind: 'unavailable' };
    const account =
      verifiedAccountId === undefined
        ? await readTrainerAccount(
            createTrainerServerApiClient(cookieHeader, configuredOrigin, send),
          )
        : { kind: 'ready' as const, id: verifiedAccountId };
    if (account.kind !== 'ready') return account;

    const progress = await loadTrainerClientProgress(
      cookieHeader,
      relationId,
      configuredOrigin,
      send,
    );
    if (progress.kind !== 'ready') return progress;
    if (progress.trainerId.toLowerCase() !== account.id.toLowerCase()) {
      return { kind: 'unavailable' };
    }
    return progress;
  } catch {
    return { kind: 'unavailable' };
  }
}
