import type { operations } from '@ovranto/api-client';
import { z } from 'zod';

import { isProgramUuid } from '@/shared/lib/program-draft-schedule';

type Creation = operations['TrainingProgramsController_create_v1'];
type DraftBody = Creation['requestBody']['content']['application/json'];
type CreatedDraft = Creation['responses'][201]['content']['application/json'];

export const trainerDraftFieldsSchema = z.object({
  title: z.string().refine((value) => {
    const length = value.trim().length;
    return length >= 2 && length <= 120;
  }),
  description: z.string().refine((value) => value.trim().length <= 5000),
  durationWeeks: z.string().refine((value) => {
    const weeks = value.trim();
    return !weeks || (/^\d+$/.test(weeks) && Number(weeks) >= 1 && Number(weeks) <= 52);
  }),
});
type DraftFields = z.infer<typeof trainerDraftFieldsSchema>;
export type DraftFieldErrors = Partial<Record<keyof DraftFields, true>>;

export function validateTrainerDraft(fields: DraftFields) {
  const title = fields.title.trim();
  const description = fields.description.trim();
  const weeks = fields.durationWeeks.trim();
  const durationWeeks = Number(weeks);
  const errors: DraftFieldErrors = {};
  const parsed = trainerDraftFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === 'title' || field === 'description' || field === 'durationWeeks')
        errors[field] = true;
    }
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
      !isProgramUuid(program?.id) ||
      !isProgramUuid(program.trainerId) ||
      program.status !== 'DRAFT' ||
      !Array.isArray(program.versions) ||
      program.versions.length !== 1 ||
      !isProgramUuid(version?.id) ||
      version.status !== 'DRAFT' ||
      version.version !== 1 ||
      version.publishedAt !== null ||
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
