import type { operations } from '@ovranto/api-client';
import { uuid, revision } from './received-template';
import type { OwnSnapshot } from './own-template';

type CreateBody =
  operations['WorkoutTemplatesController_create_v1']['requestBody']['content']['application/json'];
export type TemplateContent = Pick<CreateBody, 'title' | 'notes' | 'exercises'>;
type SetValues = Required<TemplateContent['exercises'][number]['sets'][number]>;
export const setTypes = ['WARMUP', 'WORKING', 'DROP_SET', 'AMRAP'] as const;
export const targetRules = {
  plannedReps: [1, 1000, 0],
  plannedWeightKg: [0, 999999.99, 2],
  plannedDurationSeconds: [1, 604800, 0],
  plannedDistanceMeters: [0, 99999999.99, 2],
  restSeconds: [0, 86400, 0],
  targetRpe: [1, 10, 1],
  targetRir: [0, 10, 0],
} as const;
export type Target = keyof typeof targetRules;
export const targets = Object.keys(targetRules) as Target[];
export type SetFields = Record<Target, string> & {
  setType: NonNullable<SetValues['setType']>;
  notes: string;
};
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
  return {
    setType: 'WORKING',
    notes: '',
    plannedReps: '',
    plannedWeightKg: '',
    plannedDurationSeconds: '',
    plannedDistanceMeters: '',
    restSeconds: '',
    targetRpe: '',
    targetRir: '',
  };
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
        for (const target of targets) fields[target] = String(set[target] ?? '');
        return { key: set.id, fields };
      }),
    })),
  };
}
export function validateSet(fields: SetFields): SetValues | null {
  if (!setTypes.includes(fields.setType) || fields.notes.length > 5000) return null;
  const result: SetValues = {
    setType: fields.setType,
    notes: fields.notes.trim() || null,
    plannedReps: null,
    plannedWeightKg: null,
    plannedDurationSeconds: null,
    plannedDistanceMeters: null,
    restSeconds: null,
    targetRpe: null,
    targetRir: null,
  };
  for (const field of targets) {
    const raw = fields[field].trim();
    if (!raw) continue;
    const [min, max, precision] = targetRules[field];
    const pattern = precision ? new RegExp('^\\d+(?:[.,]\\d{1,' + precision + '})?$') : /^\d+$/;
    const value = Number(raw.replace(',', '.'));
    if (!pattern.test(raw) || !Number.isFinite(value) || value < min || value > max) return null;
    result[field] = value;
  }
  return result;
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
