import { createTrainerServerApiClient, isMissingTrainerReadRoute } from './trainer-server-api';

const ASSIGNMENTS_PER_PAGE = 8;
export const MAX_CLIENT_ASSIGNMENTS_PAGE = 10_000;
const MAX_VERSION_NUMBER = 2_147_483_647;
const RELATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ClientScope = { trainerId: string; athleteId: string };

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && RELATION_ID_RE.test(value);
}

function matchesUuid(value: unknown, expected: unknown): boolean {
  return isUuid(value) && isUuid(expected) && value.toLowerCase() === expected.toLowerCase();
}

type AssignmentStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'TERMINATED';

export type TrainerClientAssignmentsResult =
  | {
      kind: 'ready';
      assignments: {
        id: string;
        title: string;
        version: number;
        status: AssignmentStatus;
      }[];
      total: number;
      page: number;
      totalPages: number;
    }
  | { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };

export function parseClientAssignmentsPage(value: string | readonly string[] | undefined): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,4}$/.test(value)) return 1;
  const page = Number(value);
  return page <= MAX_CLIENT_ASSIGNMENTS_PAGE ? page : 1;
}

/**
 * Strict, read-only SSR list of assignments for one *currently active*
 * trainer-owned collaboration. API authorization and SQL filtering happen
 * before COUNT/LIMIT/OFFSET; no personal athlete workout list is read here.
 */
export async function loadTrainerClientAssignments(
  cookieHeader: string,
  relationId: string,
  page: number,
  scope: ClientScope,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<TrainerClientAssignmentsResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!RELATION_ID_RE.test(relationId)) return { kind: 'not_found' };
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > MAX_CLIENT_ASSIGNMENTS_PAGE ||
    !isUuid(scope.trainerId) ||
    !isUuid(scope.athleteId) ||
    matchesUuid(scope.trainerId, scope.athleteId)
  ) {
    return { kind: 'unavailable' };
  }

  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const options = {
      params: {
        query: {
          trainerAthleteId: relationId,
          page,
          limit: ASSIGNMENTS_PER_PAGE,
          view: 'summary' as const,
        },
      },
    };
    let response = await api.GET('/v1/training-programs/assignments', options);
    if (isMissingTrainerReadRoute(response, '/v1/training-programs/assignments')) {
      response = await api.GET('/training-programs/assignments', options);
    }

    if (response.response.status === 401) return { kind: 'unauthenticated' };
    if (response.response.status === 403) return { kind: 'forbidden' };
    if (response.response.status === 404) return { kind: 'not_found' };
    if (response.response.status !== 200 || !response.data) return { kind: 'unavailable' };

    const { data, meta } = response.data;
    const skip = (page - 1) * ASSIGNMENTS_PER_PAGE;
    if (
      !Array.isArray(data) ||
      data.length > ASSIGNMENTS_PER_PAGE ||
      !meta ||
      !Number.isSafeInteger(meta.total) ||
      meta.total < 0 ||
      meta.take !== ASSIGNMENTS_PER_PAGE ||
      meta.skip !== skip ||
      meta.totalPages !== Math.ceil(meta.total / ASSIGNMENTS_PER_PAGE) ||
      data.length > Math.max(0, meta.total - skip)
    ) {
      return { kind: 'unavailable' };
    }

    const assignments: Extract<TrainerClientAssignmentsResult, { kind: 'ready' }>['assignments'] =
      [];
    const ids = new Set<string>();
    const versionProjections = new Map<
      string,
      { programId: string; version: number; title: string }
    >();
    const versionIdsByProgramNumber = new Map<string, string>();
    const activeVersionIds = new Set<string>();
    for (const item of data) {
      const relation = item.trainerAthlete;
      const version = item.version;
      const program = version && 'program' in version ? version.program : null;
      if (
        !isUuid(item.id) ||
        ids.has(item.id.toLowerCase()) ||
        !matchesUuid(item.trainerAthleteId, relationId) ||
        !matchesUuid(item.athleteId, scope.athleteId) ||
        !matchesUuid(item.assignedById, scope.trainerId) ||
        !matchesUuid(item.athlete?.id, scope.athleteId) ||
        !('assignedBy' in item) ||
        !matchesUuid(item.assignedBy?.id, scope.trainerId) ||
        !relation ||
        !matchesUuid(relation.id, relationId) ||
        relation.status !== 'ACTIVE' ||
        !matchesUuid(relation.trainerId, scope.trainerId) ||
        !matchesUuid(relation.athleteId, scope.athleteId) ||
        !version ||
        !matchesUuid(version.id, item.versionId) ||
        version.status !== 'PUBLISHED' ||
        !program ||
        !matchesUuid(program.id, version.programId) ||
        !matchesUuid(program.trainerId, scope.trainerId) ||
        (program.status !== 'PUBLISHED' && program.status !== 'ARCHIVED') ||
        typeof version.title !== 'string' ||
        !version.title.trim() ||
        !Number.isSafeInteger(version.version) ||
        version.version < 1 ||
        version.version > MAX_VERSION_NUMBER ||
        !(['ACTIVE', 'COMPLETED', 'CANCELLED', 'TERMINATED'] as string[]).includes(item.status)
      ) {
        return { kind: 'unavailable' };
      }

      // A published version is immutable, and (programId, version) is unique.
      // The DB permits historical reassignments but only one ACTIVE assignment
      // per (versionId, athleteId); this page already has one verified athlete.
      const versionId = version.id.toLowerCase();
      const programId = version.programId.toLowerCase();
      const numberedVersion = programId + ':' + version.version;
      const previous = versionProjections.get(versionId);
      const numberedId = versionIdsByProgramNumber.get(numberedVersion);
      if (
        (previous &&
          (previous.programId !== programId ||
            previous.version !== version.version ||
            previous.title !== version.title)) ||
        (numberedId !== undefined && numberedId !== versionId) ||
        (item.status === 'ACTIVE' && activeVersionIds.has(versionId))
      ) {
        return { kind: 'unavailable' };
      }
      versionProjections.set(versionId, {
        programId,
        version: version.version,
        title: version.title,
      });
      versionIdsByProgramNumber.set(numberedVersion, versionId);
      if (item.status === 'ACTIVE') activeVersionIds.add(versionId);

      ids.add(item.id.toLowerCase());
      assignments.push({
        id: item.id,
        title: version.title,
        version: version.version,
        status: item.status,
      });
    }

    return { kind: 'ready', assignments, total: meta.total, page, totalPages: meta.totalPages };
  } catch {
    // Invalid upstream, redirect, timeout and JSON errors cannot leak
    // credentials or render any partially validated program details.
    return { kind: 'unavailable' };
  }
}
