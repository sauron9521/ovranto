import type { operations } from '@ovranto/api-client';
import { isProgramUuid } from './program-draft-schedule';
import { isDraftRevision } from './program-draft-content';
import { parseTemplateSummary, type TemplateSummary } from './template-library';
import { readExerciseType } from './program-display-metadata';
import {
  fieldsForSet,
  setNumberFields,
  setNumberRules,
  setTypes,
  validateSet,
  type SetFields,
} from './program-draft-set';

export type TemplateBody =
  operations['WorkoutTemplatesController_create_v1']['requestBody']['content']['application/json'];
type UpdateBody =
  operations['WorkoutTemplatesController_update_v1']['requestBody']['content']['application/json'];
export type TemplateContent = Pick<UpdateBody, 'title' | 'notes' | 'exercises'>;
export type LocalSet = { key: string; fields: SetFields };
export type LocalExercise = {
  key: string;
  exerciseId: string;
  name: string;
  notes: string;
  sets: LocalSet[];
};
export type TemplateDraft = { title: string; notes: string; exercises: LocalExercise[] };
export type TemplateSnapshot = { summary: TemplateSummary; revision: string; draft: TemplateDraft };
export const templateLimits = { exercises: 40, setsPerExercise: 50, sets: 200 } as const;
export function emptyTemplate(): TemplateDraft {
  return { title: '', notes: '', exercises: [] };
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function note(v: unknown): v is string | null {
  return v === null || (typeof v === 'string' && v.length <= 5000);
}
export function parseTemplateSnapshot(value: unknown, id?: string): TemplateSnapshot | null {
  if (!record(value) || !isDraftRevision(value.revision) || !record(value.template)) return null;
  const row = value.template,
    summary = parseTemplateSummary(row);
  if (
    !summary ||
    (id && summary.id.toLowerCase() !== id.toLowerCase()) ||
    !Array.isArray(row.exercises) ||
    row.exercises.length > templateLimits.exercises
  )
    return null;
  const ids = new Set<string>(),
    exercises: LocalExercise[] = [];
  let total = 0;
  for (const [index, ex] of row.exercises.entries()) {
    if (
      !record(ex) ||
      !isProgramUuid(ex.id) ||
      ids.has(ex.id.toLowerCase()) ||
      !isProgramUuid(ex.exerciseId) ||
      typeof ex.exerciseNameSnapshot !== 'string' ||
      !ex.exerciseNameSnapshot.trim() ||
      ex.exerciseNameSnapshot.length > 120 ||
      !readExerciseType(ex.exerciseTypeSnapshot) ||
      ex.sortOrder !== index ||
      !note(ex.notes) ||
      !Array.isArray(ex.sets) ||
      ex.sets.length > templateLimits.setsPerExercise
    )
      return null;
    ids.add(ex.id.toLowerCase());
    const sets: LocalSet[] = [];
    for (const [i, set] of ex.sets.entries()) {
      if (
        !record(set) ||
        !isProgramUuid(set.id) ||
        ids.has(set.id.toLowerCase()) ||
        set.setNumber !== i + 1 ||
        !setTypes.includes(set.setType as SetFields['setType']) ||
        !note(set.notes)
      )
        return null;
      ids.add(set.id.toLowerCase());
      const fields = fieldsForSet();
      fields.setType = set.setType as SetFields['setType'];
      fields.notes = set.notes ?? '';
      for (const field of setNumberFields) {
        const v = set[field];
        if (v === null) continue;
        if (
          setNumberRules[field][2] > 0
            ? typeof v !== 'string' || !/^\d+(?:\.\d+)?$/.test(v)
            : typeof v !== 'number'
        )
          return null;
        fields[field] = String(v);
      }
      if (!validateSet(fields) || ++total > templateLimits.sets) return null;
      sets.push({ key: set.id, fields });
    }
    exercises.push({
      key: ex.id,
      exerciseId: ex.exerciseId,
      name: ex.exerciseNameSnapshot,
      notes: ex.notes ?? '',
      sets,
    });
  }
  return {
    summary,
    revision: value.revision,
    draft: { title: summary.title, notes: summary.notes ?? '', exercises },
  };
}
export function templateContent(draft: TemplateDraft): TemplateContent | null {
  const title = draft.title.trim();
  if (
    title.length < 2 ||
    title.length > 120 ||
    draft.notes.length > 5000 ||
    draft.exercises.length > templateLimits.exercises
  )
    return null;
  const exercises: TemplateContent['exercises'] = [];
  let total = 0;
  for (const exercise of draft.exercises) {
    if (
      !isProgramUuid(exercise.exerciseId) ||
      exercise.notes.length > 5000 ||
      exercise.sets.length > templateLimits.setsPerExercise
    )
      return null;
    const sets: TemplateContent['exercises'][number]['sets'] = [];
    for (const set of exercise.sets) {
      const values = validateSet(set.fields);
      if (!values || ++total > templateLimits.sets) return null;
      sets.push(values);
    }
    exercises.push({ exerciseId: exercise.exerciseId, notes: exercise.notes.trim() || null, sets });
  }
  return { title, notes: draft.notes.trim() || null, exercises };
}
export function sameTemplateContent(a: TemplateContent | null, b: TemplateContent | null) {
  return a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b);
}
