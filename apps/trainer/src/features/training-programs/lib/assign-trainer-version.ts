import type { operations } from '@ovranto/api-client';

type AssignmentBody =
  operations['TrainingProgramAssignmentsController_assignVersionToAthlete']['requestBody']['content']['application/json'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * One browser-originated POST, never a refresh/retry/refresh-token loop.
 * HTTP 5xx, network loss, timeouts and malformed 201 are ambiguous: the
 * server may have committed the assignment. The caller MUST NOT POST again.
 */
export type TrainerAssignVersionResult =
  | { kind: 'created'; assignmentId: string }
  | {
      kind:
        | 'unauthenticated'
        | 'forbidden'
        | 'not_found'
        | 'conflict'
        | 'invalid'
        | 'rate_limited'
        | 'uncertain';
    };

export async function assignTrainerVersion(
  relationId: string,
  programId: string,
  versionId: string,
  send: typeof fetch = fetch,
): Promise<TrainerAssignVersionResult> {
  if (![relationId, programId, versionId].every((value) => UUID.test(value))) {
    return { kind: 'invalid' };
  }

  const body: AssignmentBody = { trainerAthleteId: relationId };
  const url = `/backend/v1/training-programs/${encodeURIComponent(programId)}/versions/${encodeURIComponent(versionId)}/assignments`;
  try {
    const response = await send(url, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });

    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 409) return { kind: 'conflict' };
    if (response.status === 400 || response.status === 422) return { kind: 'invalid' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if (response.status !== 201) return { kind: 'uncertain' };

    // Confirm the selected scope and the persisted participant links, not just
    // HTTP 201. Nested projections must agree with the assignment's foreign keys.
    const record = asRecord(await response.json());
    const version = asRecord(record?.version);
    const program = asRecord(version?.program);
    const relation = asRecord(record?.trainerAthlete);
    const athlete = asRecord(record?.athlete);
    const assignedBy = asRecord(record?.assignedBy);
    if (
      !record ||
      !isUuid(record.id) ||
      !isUuid(record.athleteId) ||
      !isUuid(record.assignedById) ||
      record.status !== 'ACTIVE' ||
      record.trainerAthleteId !== relationId ||
      record.versionId !== versionId ||
      version?.id !== versionId ||
      version.programId !== programId ||
      version.status !== 'PUBLISHED' ||
      program?.id !== programId ||
      program.status !== 'PUBLISHED' ||
      program.trainerId !== record.assignedById ||
      relation?.id !== relationId ||
      relation.status !== 'ACTIVE' ||
      relation.trainerId !== record.assignedById ||
      relation.athleteId !== record.athleteId ||
      athlete?.id !== record.athleteId ||
      assignedBy?.id !== record.assignedById
    ) {
      return { kind: 'uncertain' };
    }
    return { kind: 'created', assignmentId: record.id };
  } catch {
    // Lost POST response is NOT proof of failed database commit.
    return { kind: 'uncertain' };
  }
}
