import {
  isProgramUuid,
  parseDraftSchedule,
  type DraftSchedule,
} from '@/shared/lib/program-draft-schedule';

import type { TrainerAccess } from './server-capability';
import { createTrainerServerApiClient, isMissingTrainerReadRoute } from './trainer-server-api';

type Result =
  | { kind: 'ready'; schedule: DraftSchedule }
  | { kind: 'read_only' }
  | Exclude<TrainerAccess, { kind: 'allowed' }>;

export async function loadTrainerDraftSchedule(
  cookieHeader: string,
  programId: string,
  versionId: string,
  configuredOrigin?: string,
  send: typeof fetch = fetch,
): Promise<Result> {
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
    const schedule = parseDraftSchedule(result.data, programId, versionId);
    return schedule ? { kind: 'ready', schedule } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
