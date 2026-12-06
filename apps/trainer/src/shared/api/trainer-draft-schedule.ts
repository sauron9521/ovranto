import {
  isDraftRevision,
  parseDraftContent,
  type DraftContent,
} from '@/shared/lib/program-draft-content';
import { parseDraftPreview, type DraftPreview } from '@/shared/lib/program-draft-preview';
import {
  isProgramUuid,
  parseDraftSchedule,
  type DraftSchedule,
} from '@/shared/lib/program-draft-schedule';

import {
  parseDraftSettings,
  type DraftSettingsSnapshot,
} from '@/shared/lib/program-draft-settings';

import type { TrainerAccess } from './server-capability';
import { createTrainerServerApiClient, isMissingTrainerReadRoute } from './trainer-server-api';

type Result<T> =
  { kind: 'ready'; value: T } | { kind: 'read_only' } | Exclude<TrainerAccess, { kind: 'allowed' }>;

async function loadDraftProjection<T>(
  cookieHeader: string,
  programId: string,
  versionId: string,
  parse: (payload: unknown, programId: string, versionId: string) => T | null,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<Result<T>> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId) || !isProgramUuid(versionId)) return { kind: 'read_only' };
  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const options = { params: { path: { programId, versionId } } };
    const path = `/v1/training-programs/${programId}/versions/${versionId}`;
    let result = await api.GET('/v1/training-programs/{programId}/versions/{versionId}', options);
    if (isMissingTrainerReadRoute(result, path)) {
      result = await api.GET('/training-programs/{programId}/versions/{versionId}', options);
    }
    if (result.response.status === 401) return { kind: 'unauthenticated' };
    if (result.response.status === 403) return { kind: 'forbidden' };
    if (result.response.status === 404) return { kind: 'read_only' };
    if (result.response.status !== 200) return { kind: 'unavailable' };
    if (result.data?.status === 'PUBLISHED') return { kind: 'read_only' };
    const value = parse(result.data, programId, versionId);
    return value ? { kind: 'ready', value } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export async function loadTrainerDraftSchedule(
  cookieHeader: string,
  programId: string,
  versionId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
) {
  const result = await loadDraftProjection<DraftSchedule>(
    cookieHeader,
    programId,
    versionId,
    parseDraftSchedule,
    configuredOrigin,
    send,
  );
  return result.kind === 'ready' ? { kind: 'ready' as const, schedule: result.value } : result;
}

export function loadTrainerDraftSettings(
  cookieHeader: string,
  programId: string,
  versionId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
) {
  return loadDraftProjection<DraftSettingsSnapshot>(
    cookieHeader,
    programId,
    versionId,
    parseDraftSettings,
    configuredOrigin,
    send,
  );
}

export function loadTrainerDraftPreview(
  cookieHeader: string,
  programId: string,
  versionId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
) {
  return loadDraftProjection<DraftPreview>(
    cookieHeader,
    programId,
    versionId,
    parseDraftPreview,
    configuredOrigin,
    send,
  );
}

export async function loadTrainerDraftContent(
  cookieHeader: string,
  programId: string,
  versionId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<Result<DraftContent>> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId) || !isProgramUuid(versionId)) return { kind: 'read_only' };
  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const result = await api.GET(
      '/v1/training-programs/{programId}/versions/{versionId}/draft-content',
      { params: { path: { programId, versionId } } },
    );
    if (result.response.status === 401) return { kind: 'unauthenticated' };
    if (result.response.status === 403) return { kind: 'forbidden' };
    if (result.response.status === 404 || result.response.status === 409)
      return { kind: 'read_only' };
    if (result.response.status !== 200) return { kind: 'unavailable' };
    const value = parseDraftContent(result.data, programId, versionId);
    return value ? { kind: 'ready', value } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export async function loadTrainerReviewedPreview(
  cookieHeader: string,
  programId: string,
  versionId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<Result<{ preview: DraftPreview; revision: string }>> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId) || !isProgramUuid(versionId)) return { kind: 'read_only' };
  try {
    const api = createTrainerServerApiClient(cookieHeader, configuredOrigin, send);
    const result = await api.GET(
      '/v1/training-programs/{programId}/versions/{versionId}/draft-content',
      { params: { path: { programId, versionId } } },
    );
    if (result.response.status === 401) return { kind: 'unauthenticated' };
    if (result.response.status === 403) return { kind: 'forbidden' };
    if (result.response.status === 404 || result.response.status === 409)
      return { kind: 'read_only' };
    if (result.response.status !== 200 || !isDraftRevision(result.data?.revision))
      return { kind: 'unavailable' };
    const preview = parseDraftPreview(result.data.version, programId, versionId);
    return preview
      ? { kind: 'ready', value: { preview, revision: result.data.revision } }
      : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
