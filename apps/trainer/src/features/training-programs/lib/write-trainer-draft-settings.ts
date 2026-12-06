import type { operations } from '@ovranto/api-client';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import {
  parseDraftSettings,
  settingsFields,
  type DraftSettingsSnapshot,
  type SettingsFields,
} from '@/shared/lib/program-draft-settings';
import { validateTrainerDraft, type DraftFieldErrors } from './create-trainer-draft';
import { requestDraftSchedule, type DraftWriteFailure } from './request-draft-schedule';

type Body =
  operations['TrainingProgramVersionsController_updateDraftVersion_v1']['requestBody']['content']['application/json'];

export function validateDraftSettings(fields: SettingsFields, initial: DraftSettingsSnapshot) {
  const { errors, body } = validateTrainerDraft(fields);
  const durationWeeks = body.durationWeeks ?? null;
  const durationConflict =
    durationWeeks !== null && durationWeeks < initial.lastWorkoutWeek && !errors.durationWeeks;
  const changes: Body = {};
  if (body.title !== initial.title) changes.title = body.title;
  if ((body.description ?? null) !== initial.description)
    changes.description = body.description ?? null;
  if (durationWeeks !== initial.durationWeeks) changes.durationWeeks = durationWeeks;
  return { errors: errors as DraftFieldErrors, durationConflict, changes };
}

export type SettingsWriteResult = { kind: 'saved' } | DraftWriteFailure;

export async function writeTrainerDraftSettings(
  initial: DraftSettingsSnapshot,
  fields: SettingsFields,
  send: typeof fetch = fetch,
): Promise<SettingsWriteResult> {
  const { errors, durationConflict, changes } = validateDraftSettings(fields, initial);
  if (
    !isProgramUuid(initial.programId) ||
    !isProgramUuid(initial.id) ||
    durationConflict ||
    Object.keys(errors).length ||
    !Object.keys(changes).length
  )
    return { kind: 'invalid' };
  const path = '/backend/v1/training-programs/' + initial.programId + '/versions/' + initial.id;
  const result = await requestDraftSchedule(initial, path, 'PATCH', changes, send, (payload) => {
    const saved = parseDraftSettings(payload, initial.programId, initial.id);
    return (
      saved !== null &&
      (Object.keys(changes) as (keyof Body)[]).every((key) => saved[key] === changes[key])
    );
  });
  return result.kind === 'ready' ? { kind: 'saved' } : result;
}

export function hasSettingsChanges(initial: DraftSettingsSnapshot, fields: SettingsFields) {
  const original = settingsFields(initial);
  return (Object.keys(original) as (keyof SettingsFields)[]).some(
    (key) => original[key] !== fields[key],
  );
}
