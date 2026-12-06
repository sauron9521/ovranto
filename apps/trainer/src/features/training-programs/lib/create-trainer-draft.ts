import type { operations } from '@ovranto/api-client';

type Creation = operations['TrainingProgramsController_create_v1'];
type DraftBody = Creation['requestBody']['content']['application/json'];
type CreatedDraft = Creation['responses'][201]['content']['application/json'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DraftFields = { title: string; description: string; durationWeeks: string };
export type DraftFieldErrors = Partial<Record<keyof DraftFields, true>>;

export function validateTrainerDraft(fields: DraftFields) {
  const title = fields.title.trim();
  const description = fields.description.trim();
  const weeks = fields.durationWeeks.trim();
  const durationWeeks = Number(weeks);
  const errors: DraftFieldErrors = {};
  if (title.length < 2 || title.length > 120) errors.title = true;
  if (description.length > 5000) errors.description = true;
  if (weeks && (!/^\d+$/.test(weeks) || durationWeeks < 1 || durationWeeks > 52)) {
    errors.durationWeeks = true;
  }
  const body: DraftBody = {
    title,
    ...(description && { description }),
    ...(weeks && { durationWeeks }),
  };
  return { errors, body };
}

export type CreateTrainerDraftResult =
  | { kind: 'created'; programId: string }
  | { kind: 'invalid' | 'rate_limited' | 'unauthenticated' | 'forbidden' | 'uncertain' };

export async function createTrainerDraft(
  body: DraftBody,
  send: typeof fetch = fetch,
): Promise<CreateTrainerDraftResult> {
  try {
    // An ambiguous response may already have committed a draft. Send exactly once.
    const response = await send('/backend/v1/training-programs', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if ([400, 404, 409, 422].includes(response.status)) return { kind: 'invalid' };
    if (response.status !== 201) return { kind: 'uncertain' };

    const program = (await response.json()) as Partial<CreatedDraft> | null;
    const version = program?.versions?.[0];
    if (
      typeof program?.id !== 'string' ||
      !UUID.test(program.id) ||
      program.status !== 'DRAFT' ||
      !Array.isArray(program.versions) ||
      program.versions.length !== 1 ||
      version?.status !== 'DRAFT' ||
      version.version !== 1 ||
      version.title !== body.title ||
      version.description !== (body.description ?? null) ||
      version.durationWeeks !== (body.durationWeeks ?? null)
    ) {
      return { kind: 'uncertain' };
    }
    return { kind: 'created', programId: program.id };
  } catch {
    return { kind: 'uncertain' };
  }
}
