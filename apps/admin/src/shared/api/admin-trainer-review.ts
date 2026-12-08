import { readCompatibleFetchRoute, type operations } from '@ovranto/api-client';

import { accountIdPattern } from './admin-user-detail';
import { getAdminApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';

const QUEUE_LIMIT = 50;
const legacyPath = '/admin/trainer-applications';
const versionedPath = '/v1/admin/trainer-applications';

type Application =
  operations['TrainerReviewController_findPending_v1']['responses'][200]['content']['application/json'][number];
type PendingApplication = Pick<Application, 'id' | 'userId' | 'createdAt' | 'applicantNote'>;

type TrainerReviewQueue =
  | { kind: 'ready'; applications: PendingApplication[]; atLimit: boolean }
  | { kind: 'unauthenticated' | 'forbidden' | 'unavailable' };

function parsePendingApplications(payload: unknown): PendingApplication[] | null {
  if (!Array.isArray(payload) || payload.length > QUEUE_LIMIT) return null;

  const applications: PendingApplication[] = [];
  const seenIds = new Set<string>();
  let previousCreatedAt = -Infinity;
  for (const entry of payload as unknown[]) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;

    const { id, userId, status, createdAt, applicantNote } = entry as Record<string, unknown>;
    if (
      typeof id !== 'string' ||
      !accountIdPattern.test(id) ||
      typeof userId !== 'string' ||
      !accountIdPattern.test(userId) ||
      status !== 'PENDING' ||
      typeof createdAt !== 'string' ||
      !Number.isFinite(Date.parse(createdAt)) ||
      (applicantNote !== null && (typeof applicantNote !== 'string' || applicantNote.length > 1000))
    ) {
      return null;
    }
    // The API returns the oldest pending rows first. Reject inconsistent
    // snapshots rather than display duplicate applications or misleading counts.
    const normalizedId = id.toLowerCase();
    const timestamp = Date.parse(createdAt);
    if (seenIds.has(normalizedId) || timestamp < previousCreatedAt) return null;
    seenIds.add(normalizedId);
    previousCreatedAt = timestamp;
    applications.push({ id, userId, createdAt, applicantNote });
  }
  return applications;
}

/** Server-only. The queue API independently checks the current operator permission. */
export async function readAdminTrainerReviewQueue(
  cookieHeader: string,
  configured?: string,
  send: typeof fetch = fetch,
): Promise<TrainerReviewQueue> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  try {
    const resolved = configured ?? readConfiguredApiOrigin();
    if (!resolved?.trim()) return { kind: 'unavailable' };
    const origin = getAdminApiOrigin(resolved);
    const signal = AbortSignal.timeout(5000);
    const response = await readCompatibleFetchRoute(versionedPath, signal, (versioned) =>
      send(origin + (versioned ? versionedPath : legacyPath), {
        headers: { cookie: cookieHeader, accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal,
      }),
    );
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status !== 200) return { kind: 'unavailable' };

    const applications = parsePendingApplications(await response.json());
    if (!applications) return { kind: 'unavailable' };
    return { kind: 'ready', applications, atLimit: applications.length === QUEUE_LIMIT };
  } catch {
    return { kind: 'unavailable' };
  }
}
