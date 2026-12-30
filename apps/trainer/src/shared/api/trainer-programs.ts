import { isLatestProgramVersion } from '@/shared/lib/program-version';
import { readProgramTimestamp } from '@/shared/lib/program-display-metadata';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';

import type { TrainerAccess } from './server-capability';
import {
  createTrainerServerApiClient,
  isMissingTrainerReadRoute,
  readTrainerAccount,
} from './trainer-server-api';

const PREVIEW_LIMIT = 5;
const PAGE_SIZE = 12;
const MAX_PAGE = 10_000;

export type TrainerProgramStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
type QueryValue = string | string[] | undefined;
type ListQuery = { page: number; status?: TrainerProgramStatus };
type Failure = Exclude<TrainerAccess, { kind: 'allowed' }>;
type ProgramSummary = {
  id: string;
  title: string;
  status: TrainerProgramStatus;
  updatedAt: string | null;
};
type ProgramPage = {
  kind: 'ready';
  programs: ProgramSummary[];
  total: number;
  totalPages: number;
};
type ProgramDetail = {
  kind: 'ready';
  trainerId: string;
  createdAt: string | null;
  updatedAt: string | null;
  status: TrainerProgramStatus;
  latest: {
    id: string;
    version: number;
    title: string;
    description: string | null;
    durationWeeks: number | null;
    status: 'DRAFT' | 'PUBLISHED';
  };
};

function isProgramStatus(value: unknown): value is TrainerProgramStatus {
  return value === 'DRAFT' || value === 'PUBLISHED' || value === 'ARCHIVED';
}

export function parseTrainerProgramsQuery(page: QueryValue, status: QueryValue): ListQuery {
  const parsed = typeof page === 'string' && /^[1-9][0-9]{0,4}$/.test(page) ? Number(page) : 1;
  return {
    page: parsed <= MAX_PAGE ? parsed : 1,
    status: isProgramStatus(status) ? status : undefined,
  };
}

export function trainerProgramsHref(page: number, status?: TrainerProgramStatus) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? '/workspace/programs?' + query : '/workspace/programs';
}

async function loadProgramPage(
  cookieHeader: string,
  { page, status }: ListQuery,
  limit: number,
  configuredOrigin: string | undefined,
  send: typeof fetch,
): Promise<ProgramPage | Failure> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) return { kind: 'unavailable' };

  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const account = await readTrainerAccount(api);
    if (account.kind !== 'ready') return account;
    const options = { params: { query: { page, limit, status } } };
    let result = await api.GET('/v1/training-programs', options);
    if (isMissingTrainerReadRoute(result, '/v1/training-programs')) {
      result = await api.GET('/training-programs', options);
    }
    const { response, data: payload } = result;
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status !== 200 || !payload) return { kind: 'unavailable' };

    const { data, meta } = payload;
    const skip = (page - 1) * limit;
    if (
      !Array.isArray(data) ||
      data.length > limit ||
      !meta ||
      !Number.isSafeInteger(meta.total) ||
      meta.total < 0 ||
      meta.skip !== skip ||
      meta.take !== limit ||
      meta.totalPages !== Math.ceil(meta.total / limit) ||
      data.length > Math.max(0, meta.total - skip)
    ) {
      return { kind: 'unavailable' };
    }

    const programs: ProgramSummary[] = [];
    const ids = new Set<string>();
    const latestVersionIds = new Set<string>();
    for (const item of data) {
      const version = item?.versions?.[0];
      if (
        !isProgramUuid(item?.id) ||
        !isProgramUuid(item.trainerId) ||
        item.trainerId.toLowerCase() !== account.id.toLowerCase() ||
        ids.has(item.id.toLowerCase()) ||
        !isProgramStatus(item.status) ||
        (status !== undefined && item.status !== status) ||
        !Array.isArray(item.versions) ||
        item.versions.length !== 1 ||
        !isLatestProgramVersion(version) ||
        latestVersionIds.has(version.id.toLowerCase())
      ) {
        return { kind: 'unavailable' };
      }
      ids.add(item.id.toLowerCase());
      latestVersionIds.add(version.id.toLowerCase());
      programs.push({
        id: item.id,
        title: version.title,
        status: item.status,
        updatedAt: readProgramTimestamp(item.updatedAt),
      });
    }

    return {
      kind: 'ready',
      programs,
      total: meta.total,
      totalPages: Math.min(meta.totalPages, MAX_PAGE),
    };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function loadTrainerPrograms(
  cookieHeader: string,
  query: ListQuery,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
) {
  return loadProgramPage(cookieHeader, query, PAGE_SIZE, configuredOrigin, send);
}

export async function loadTrainerRecentPrograms(
  cookieHeader: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<Omit<ProgramPage, 'totalPages'> | Failure> {
  const result = await loadProgramPage(
    cookieHeader,
    { page: 1 },
    PREVIEW_LIMIT,
    configuredOrigin,
    send,
  );
  return result.kind === 'ready'
    ? { kind: 'ready', programs: result.programs, total: result.total }
    : result;
}

export async function loadTrainerProgram(
  cookieHeader: string,
  programId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<ProgramDetail | Failure | { kind: 'not_found' }> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId)) return { kind: 'not_found' };
  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    // The optional ID is only from this render's trusted same-cookie capability
    // check. Older API versions require a fresh independent account read.
    if (verifiedAccountId !== undefined && !isProgramUuid(verifiedAccountId))
      return { kind: 'unavailable' };
    const account =
      verifiedAccountId === undefined
        ? await readTrainerAccount(api)
        : { kind: 'ready' as const, id: verifiedAccountId };
    if (account.kind !== 'ready') return account;
    const options = { params: { path: { programId } } };
    let result = await api.GET('/v1/training-programs/{programId}', options);
    if (isMissingTrainerReadRoute(result, '/v1/training-programs/' + programId)) {
      result = await api.GET('/training-programs/{programId}', options);
    }
    const { response, data } = result;
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 404) return { kind: 'not_found' };
    const latest = data?.versions?.[0];
    if (
      response.status !== 200 ||
      typeof data?.id !== 'string' ||
      data.id.toLowerCase() !== programId.toLowerCase() ||
      !isProgramUuid(data.trainerId) ||
      data.trainerId.toLowerCase() !== account.id.toLowerCase() ||
      !isProgramStatus(data.status) ||
      !Array.isArray(data.versions) ||
      data.versions.length !== 1 ||
      !latest ||
      !isProgramUuid(latest.id) ||
      !Number.isSafeInteger(latest.version) ||
      latest.version < 1 ||
      typeof latest.title !== 'string' ||
      !latest.title.trim() ||
      (latest.description !== null && typeof latest.description !== 'string') ||
      (latest.durationWeeks !== null &&
        (!Number.isSafeInteger(latest.durationWeeks) ||
          latest.durationWeeks < 1 ||
          latest.durationWeeks > 52)) ||
      (latest.status !== 'DRAFT' && latest.status !== 'PUBLISHED')
    ) {
      return { kind: 'unavailable' };
    }

    const { id, version, title, description, durationWeeks, status } = latest;
    return {
      kind: 'ready',
      trainerId: data.trainerId,
      createdAt: readProgramTimestamp(data.createdAt),
      updatedAt: readProgramTimestamp(data.updatedAt),
      status: data.status,
      latest: { id, version, title, description, durationWeeks, status },
    };
  } catch {
    return { kind: 'unavailable' };
  }
}
