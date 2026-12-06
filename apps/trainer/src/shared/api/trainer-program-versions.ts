import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { parseVersionPreview, type DraftPreview } from '@/shared/lib/program-draft-preview';
import { parseProgramVersion, type ProgramVersionSummary } from '@/shared/lib/program-version';
import { createTrainerServerApiClient, isMissingTrainerReadRoute } from './trainer-server-api';

const limit = 20;
type Failure = { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' };
type History = {
  kind: 'ready';
  versions: ProgramVersionSummary[];
  nextBeforeVersion: number | null;
};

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

export async function loadTrainerVersionHistory(
  cookie: string,
  programId: string,
  beforeVersion?: number,
  origin?: string,
  send: typeof fetch = fetch,
): Promise<History | Failure> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId)) return { kind: 'not_found' };
  if (
    beforeVersion !== undefined &&
    (!Number.isSafeInteger(beforeVersion) || beforeVersion < 1 || beforeVersion > 2147483647)
  )
    return { kind: 'unavailable' };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    const options = { params: { path: { programId }, query: { limit, beforeVersion } } };
    let result = await api.GET('/v1/training-programs/{programId}/published-versions', options);
    if (
      isMissingTrainerReadRoute(
        result,
        '/v1/training-programs/' + programId + '/published-versions',
      )
    )
      result = await api.GET('/training-programs/{programId}/published-versions', options);
    if (result.response.status !== 200) return failure(result.response.status);
    const page = result.data;
    if (!Array.isArray(page?.data) || page.data.length > limit) return { kind: 'unavailable' };
    const versions: ProgramVersionSummary[] = [];
    const ids = new Set<string>();
    let previous = beforeVersion ?? 2147483648;
    for (const value of page.data) {
      const row = parseProgramVersion(value, programId);
      if (
        !row ||
        row.status !== 'PUBLISHED' ||
        row.version >= previous ||
        ids.has(row.id.toLowerCase())
      )
        return { kind: 'unavailable' };
      ids.add(row.id.toLowerCase());
      previous = row.version;
      versions.push(row);
    }
    if (
      page.nextBeforeVersion !== null &&
      (versions.length !== limit || page.nextBeforeVersion !== previous || previous <= 1)
    )
      return { kind: 'unavailable' };
    return { kind: 'ready', versions, nextBeforeVersion: page.nextBeforeVersion };
  } catch {
    return { kind: 'unavailable' };
  }
}

export async function loadTrainerPublishedVersion(
  cookie: string,
  programId: string,
  versionId: string,
  origin?: string,
  send: typeof fetch = fetch,
): Promise<{ kind: 'ready'; preview: DraftPreview; version: ProgramVersionSummary } | Failure> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId) || !isProgramUuid(versionId)) return { kind: 'not_found' };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    const options = { params: { path: { programId, versionId } } };
    let result = await api.GET('/v1/training-programs/{programId}/versions/{versionId}', options);
    if (
      isMissingTrainerReadRoute(
        result,
        '/v1/training-programs/' + programId + '/versions/' + versionId,
      )
    )
      result = await api.GET('/training-programs/{programId}/versions/{versionId}', options);
    if (result.response.status !== 200) return failure(result.response.status);
    const version = parseProgramVersion(result.data, programId);
    if (version?.status === 'DRAFT') return { kind: 'not_found' };
    const preview = parseVersionPreview(result.data, programId, versionId, 'PUBLISHED');
    return version?.status === 'PUBLISHED' && preview
      ? { kind: 'ready', preview, version }
      : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
