import type { operations } from '@ovranto/api-client';
import {
  fieldsForSet,
  setNumberFields,
  setNumberRules,
  setTypes,
  validateSet as validatePrescriptionSet,
  type SetFields,
} from '@ovranto/api-client/prescription-fields';
import { uuid, revision } from './received-template';
import type { OwnSnapshot } from './own-template';

type CreateBody =
  operations['WorkoutTemplatesController_create_v1']['requestBody']['content']['application/json'];
export type TemplateContent = Pick<CreateBody, 'title' | 'notes' | 'exercises'>;
type SetValues = Required<TemplateContent['exercises'][number]['sets'][number]>;
export { setTypes, setNumberRules as targetRules, setNumberFields as targets };
export type { SetFields, SetNumberField as Target } from '@ovranto/api-client/prescription-fields';
export type LocalSet = { key: string; fields: SetFields };
export type LocalExercise = {
  key: string;
  exerciseId: string;
  name: string;
  notes: string;
  sets: LocalSet[];
};
export type TemplateDraft = { title: string; notes: string; exercises: LocalExercise[] };
export const limits = { exercises: 40, setsPerExercise: 50, sets: 200 };
export function blankSet(): SetFields {
  return fieldsForSet();
}
export function draftFromSnapshot(snapshot: OwnSnapshot | null): TemplateDraft {
  if (!snapshot) return { title: '', notes: '', exercises: [] };
  const row = snapshot.template;
  return {
    title: row.title,
    notes: row.notes ?? '',
    exercises: row.exercises.map((ex) => ({
      key: ex.id,
      exerciseId: ex.exerciseId,
      name: ex.exerciseNameSnapshot,
      notes: ex.notes ?? '',
      sets: ex.sets.map((set) => {
        const fields = blankSet();
        fields.setType = set.setType;
        fields.notes = set.notes ?? '';
        for (const target of setNumberFields) fields[target] = String(set[target] ?? '');
        return { key: set.id, fields };
      }),
    })),
  };
}
export function validateSet(fields: SetFields): SetValues | null {
  return validatePrescriptionSet(fields);
}
export function templateContent(draft: TemplateDraft): TemplateContent | null {
  const title = draft.title.trim();
  if (
    title.length < 2 ||
    title.length > 120 ||
    draft.notes.length > 5000 ||
    draft.exercises.length > limits.exercises
  )
    return null;
  const exercises: TemplateContent['exercises'] = [];
  let total = 0;
  for (const ex of draft.exercises) {
    if (
      !uuid.safeParse(ex.exerciseId).success ||
      ex.notes.length > 5000 ||
      ex.sets.length > limits.setsPerExercise
    )
      return null;
    const sets: TemplateContent['exercises'][number]['sets'] = [];
    for (const set of ex.sets) {
      const values = validateSet(set.fields);
      if (!values || ++total > limits.sets) return null;
      sets.push(values);
    }
    exercises.push({ exerciseId: ex.exerciseId, notes: ex.notes.trim() || null, sets });
  }
  return { title, notes: draft.notes.trim() || null, exercises };
}
export function sameContent(a: TemplateContent | null, b: TemplateContent | null) {
  return !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
}
export function canEditTemplate(base: OwnSnapshot | null, folderId: string | null) {
  return (
    (folderId === null || uuid.safeParse(folderId).success) &&
    (!base ||
      (uuid.safeParse(base.template.id).success &&
        base.template.folderId === folderId &&
        base.template.archivedAt === null &&
        revision.safeParse(base.revision).success))
  );
}
export function moveRow<T>(rows: T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}
export function ownCatalogExercise(
  row: { id: string; source: string; createdById: string | null; isArchived: boolean },
  actorId: string,
) {
  return (
    uuid.safeParse(row.id).success &&
    !row.isArchived &&
    (row.source === 'GLOBAL' ||
      (['ATHLETE_CUSTOM', 'TRAINER_CUSTOM'].includes(row.source) && row.createdById === actorId))
  );
}
