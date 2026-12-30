import { isLatestProgramVersion } from '@/shared/lib/program-version';
import {
  createTrainerServerApiClient,
  isMissingTrainerReadRoute,
  readTrainerAccount,
} from './trainer-server-api';

const PROGRAM_PAGE_SIZE = 8;
const MAX_PAGE = 10_000;
const VERSION_PAGE_SIZE = 40;
const MAX_VERSION_NUMBER = 2_147_483_647;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type QueryValue = string | readonly string[] | undefined;
type ProgramSelectorQuery = {
  page: number;
  expectedTrainerId: string;
  programId?: QueryValue;
  versionId?: QueryValue;
  beforeVersion?: number;
};

type ProgramChoice = { id: string; title: string };
type VersionChoice = { id: string; title: string; version: number };

type VersionSelection =
  | { kind: 'none' | 'not_found' | 'unavailable' }
  | {
      kind: 'ready';
      program: ProgramChoice;
      versions: VersionChoice[];
      selectedVersion: VersionChoice | null;
      nextBeforeVersion: number | null;
    };

export type TrainerProgramSelectorResult =
  | {
      kind: 'ready';
      programs: ProgramChoice[];
      total: number;
      page: number;
      totalPages: number;
      selection: VersionSelection;
    }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden' }
  | { kind: 'scope_unavailable' }
  | { kind: 'unavailable' };

export function parseProgramChoicePage(value: QueryValue): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,4}$/.test(value)) return 1;
  const parsed = Number(value);
  return parsed <= MAX_PAGE ? parsed : 1;
}

export function parseVersionCursor(value: QueryValue): number | undefined {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined;
  const parsed = Number(value);
  return parsed <= MAX_VERSION_NUMBER ? parsed : undefined;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isPublishedAt(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

async function loadPublishedVersionSelection(
  api: ReturnType<typeof createTrainerServerApiClient>,
  program: ProgramChoice,
  versionId: QueryValue,
  beforeVersion: number | undefined,
): Promise<VersionSelection | { kind: 'unauthenticated' } | { kind: 'forbidden' }> {
  const options = {
    params: {
      path: { programId: program.id },
      query: { limit: VERSION_PAGE_SIZE, beforeVersion },
    },
  };
  let result = await api.GET('/v1/training-programs/{programId}/published-versions', options);
  const path = `/v1/training-programs/${encodeURIComponent(program.id)}/published-versions`;
  if (isMissingTrainerReadRoute(result, path)) {
    result = await api.GET('/training-programs/{programId}/published-versions', options);
  }
  const { response, data: page } = result;
  if (response.status === 401) return { kind: 'unauthenticated' };
  if (response.status === 403) return { kind: 'forbidden' };
  if (response.status === 404) return { kind: 'not_found' };
  if (
    response.status !== 200 ||
    !Array.isArray(page?.data) ||
    page.data.length > VERSION_PAGE_SIZE
  ) {
    return { kind: 'unavailable' };
  }

  const versions: VersionChoice[] = [];
  const ids = new Set<string>();
  let previous = beforeVersion ?? MAX_VERSION_NUMBER + 1;
  for (const row of page.data) {
    if (
      !row ||
      !isUuid(row.id) ||
      ids.has(row.id.toLowerCase()) ||
      row.programId !== program.id ||
      row.status !== 'PUBLISHED' ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      row.version >= previous ||
      typeof row.title !== 'string' ||
      !row.title.trim() ||
      !isPublishedAt(row.publishedAt)
    ) {
      return { kind: 'unavailable' };
    }
    previous = row.version;
    ids.add(row.id.toLowerCase());
    versions.push({ id: row.id, title: row.title, version: row.version });
  }

  const { nextBeforeVersion } = page;
  if (
    nextBeforeVersion !== null &&
    (versions.length !== VERSION_PAGE_SIZE || nextBeforeVersion !== previous || previous <= 1)
  ) {
    return { kind: 'unavailable' };
  }

  return {
    kind: 'ready',
    program,
    versions,
    nextBeforeVersion,
    selectedVersion: isUuid(versionId)
      ? (versions.find((version) => version.id.toLowerCase() === versionId.toLowerCase()) ?? null)
      : null,
  };
}

/**
 * A bounded read-only chooser, not an assignment intent/commit.
 * Current-grant and ACTIVE collaboration checks run in the protected route
 * before this loader; Nest remains authoritative for trainer-owned programs.
 */
export async function loadTrainerProgramSelector(
  cookieHeader: string,
  { page, expectedTrainerId, programId, versionId, beforeVersion }: ProgramSelectorQuery,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<TrainerProgramSelectorResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!isUuid(expectedTrainerId)) return { kind: 'scope_unavailable' };
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > MAX_PAGE ||
    (beforeVersion !== undefined &&
      (!Number.isSafeInteger(beforeVersion) ||
        beforeVersion < 1 ||
        beforeVersion > MAX_VERSION_NUMBER))
  ) {
    return { kind: 'unavailable' };
  }

  let scopeVerified = false;
  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const account = await readTrainerAccount(api, verifiedAccountId);
    if (account.kind === 'unavailable') return { kind: 'scope_unavailable' };
    if (account.kind !== 'ready') return account;
    // Bind the earlier collaboration to the independently authenticated account.
    // Do not fetch or render private data if the two projections disagree.
    if (account.id.toLowerCase() !== expectedTrainerId.toLowerCase())
      return { kind: 'scope_unavailable' };
    scopeVerified = true;
    const options = {
      params: { query: { page, limit: PROGRAM_PAGE_SIZE, status: 'PUBLISHED' as const } },
    };
    let response = await api.GET('/v1/training-programs', options);
    if (isMissingTrainerReadRoute(response, '/v1/training-programs')) {
      response = await api.GET('/training-programs', options);
    }
    if (response.response.status === 401) return { kind: 'unauthenticated' };
    if (response.response.status === 403) return { kind: 'forbidden' };
    if (response.response.status !== 200 || !response.data) return { kind: 'unavailable' };

    const { data, meta } = response.data;
    const skip = (page - 1) * PROGRAM_PAGE_SIZE;
    if (
      !Array.isArray(data) ||
      data.length > PROGRAM_PAGE_SIZE ||
      !meta ||
      !Number.isSafeInteger(meta.total) ||
      meta.total < 0 ||
      meta.skip !== skip ||
      meta.take !== PROGRAM_PAGE_SIZE ||
      meta.totalPages !== Math.ceil(meta.total / PROGRAM_PAGE_SIZE) ||
      data.length > Math.max(0, meta.total - skip)
    ) {
      return { kind: 'unavailable' };
    }

    const programs: ProgramChoice[] = [];
    const ids = new Set<string>();
    const latestVersionIds = new Set<string>();
    for (const item of data) {
      const latest = item?.versions?.[0];
      if (
        !isUuid(item?.id) ||
        ids.has(item.id.toLowerCase()) ||
        !isUuid(item.trainerId) ||
        item.trainerId.toLowerCase() !== account.id.toLowerCase() ||
        item.status !== 'PUBLISHED' ||
        !Array.isArray(item.versions) ||
        item.versions.length !== 1 ||
        !isLatestProgramVersion(latest) ||
        latestVersionIds.has(latest.id.toLowerCase())
      ) {
        return { kind: 'unavailable' };
      }
      ids.add(item.id.toLowerCase());
      latestVersionIds.add(latest.id.toLowerCase());
      // The title previews the latest version; this may itself be a DRAFT.
      // Draft versions are never offered in the actual version selector.
      programs.push({ id: item.id, title: latest.title });
    }

    // Only use the canonical program ID from the current scoped program page.
    const program = isUuid(programId)
      ? programs.find((entry) => entry.id.toLowerCase() === programId.toLowerCase())
      : undefined;
    const selection = program
      ? await loadPublishedVersionSelection(api, program, versionId, beforeVersion)
      : ({ kind: programId === undefined ? 'none' : 'not_found' } as const);
    if (selection.kind === 'unauthenticated' || selection.kind === 'forbidden') return selection;

    return {
      kind: 'ready',
      programs,
      total: meta.total,
      page,
      totalPages: Math.min(meta.totalPages, MAX_PAGE),
      selection,
    };
  } catch {
    // No partial response, session cookie or upstream error crosses the SSR boundary.
    return { kind: scopeVerified ? 'unavailable' : 'scope_unavailable' };
  }
}
