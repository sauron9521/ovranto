import type { operations } from '@ovranto/api-client';
import { parseDraftSchedule } from './program-draft-schedule';

type UpdateBody =
  operations['TrainingProgramVersionsController_updateDraftVersion_v1']['requestBody']['content']['application/json'];
export type DraftSettings = Required<UpdateBody>;
export type DraftSettingsSnapshot = DraftSettings & {
  programId: string;
  id: string;
  lastWorkoutWeek: number;
};
export type SettingsFields = { title: string; description: string; durationWeeks: string };

export function parseDraftSettings(
  value: unknown,
  programId: string,
  versionId: string,
): DraftSettingsSnapshot | null {
  const schedule = parseDraftSchedule(value, programId, versionId);
  if (!schedule || !value || typeof value !== 'object') return null;
  const { title, description } = value as Partial<DraftSettings>;
  if (
    typeof title !== 'string' ||
    title.trim().length < 2 ||
    title.length > 120 ||
    (description !== null && (typeof description !== 'string' || description.length > 5000))
  )
    return null;
  return {
    programId: schedule.programId,
    id: schedule.id,
    title,
    description,
    durationWeeks: schedule.durationWeeks,
    lastWorkoutWeek: Math.max(0, ...schedule.days.map((day) => day.weekNumber)),
  };
}

export function settingsFields(snapshot: DraftSettings): SettingsFields {
  return {
    title: snapshot.title,
    description: snapshot.description ?? '',
    durationWeeks: String(snapshot.durationWeeks ?? ''),
  };
}
