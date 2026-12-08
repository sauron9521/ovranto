import {
  isProgramUuid,
  type DraftDay,
  type DraftSchedule,
} from '@/shared/lib/program-draft-schedule';
import { validateSet } from '@/shared/lib/program-draft-set';
import { templateContent, type TemplateSnapshot } from '@/shared/lib/template-editor';
import { replaceLocalDay } from './local-draft-structure';
import { planDraftStructure } from './draft-structural-plan';

export type TemplateImportResult =
  | { kind: 'ready'; schedule: DraftSchedule; day: DraftDay }
  | { kind: 'invalid' | 'limit' | 'occupied' };

export function freeTemplateSlots(schedule: DraftSchedule) {
  const used = new Set(schedule.days.map((day) => (day.weekNumber - 1) * 7 + day.dayNumber));
  return Array.from({ length: (schedule.durationWeeks ?? 52) * 7 }, (_, i) => i + 1).filter(
    (slot) => !used.has(slot),
  );
}

export function importWorkoutTemplate(
  base: DraftSchedule,
  working: DraftSchedule,
  source: TemplateSnapshot,
  slot: number,
  names: ReadonlyMap<string, string>,
): TemplateImportResult {
  if (
    source.summary.archivedAt !== null ||
    !Number.isSafeInteger(slot) ||
    slot < 1 ||
    slot > (working.durationWeeks ?? 52) * 7
  )
    return { kind: 'invalid' };
  if (!freeTemplateSlots(working).includes(slot)) return { kind: 'occupied' };
  const content = templateContent(source.draft);
  if (!content || !content.exercises.length || content.exercises.some((ex) => !ex.sets.length))
    return { kind: 'invalid' };
  if (
    1 + content.exercises.length + content.exercises.reduce((n, ex) => n + ex.sets.length, 0) >
    50
  )
    return { kind: 'limit' };
  if (
    content.exercises.some(
      (ex) => !isProgramUuid(ex.exerciseId) || !names.get(ex.exerciseId)?.trim(),
    )
  )
    return { kind: 'invalid' };
  const day: DraftDay = {
    id: crypto.randomUUID(),
    weekNumber: Math.ceil(slot / 7),
    dayNumber: ((slot - 1) % 7) + 1,
    title: content.title,
    notes: content.notes ?? null,
    exercises: content.exercises.map((ex, index) => ({
      id: crypto.randomUUID(),
      exerciseId: ex.exerciseId,
      exerciseNameSnapshot: names.get(ex.exerciseId)!,
      notes: ex.notes ?? null,
      sets: ex.sets.map((_set, i) => ({
        id: crypto.randomUUID(),
        setNumber: i + 1,
        ...validateSet(source.draft.exercises[index]!.sets[i]!.fields)!,
      })),
    })),
  };
  const schedule = replaceLocalDay(working, day);
  const plan = planDraftStructure(base, schedule);
  return plan.kind === 'ready' ? { kind: 'ready', schedule, day } : plan;
}
