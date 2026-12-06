import { draftRecoveryPrefix } from '@/shared/lib/draft-recovery-storage';
import { isDraftRevision, type DraftContent } from '@/shared/lib/program-draft-content';
import {
  parseDraftSchedule,
  isProgramUuid,
  type DraftSchedule,
} from '@/shared/lib/program-draft-schedule';
import { setNumberRules, setNumberFields } from '@/shared/lib/program-draft-set';
import { applyContentChange, sameSchedule, type ContentChange } from './draft-content-changes';
import { planDraftStructure } from './draft-structural-plan';

export const recoveryMaxAge = 7 * 24 * 60 * 60 * 1000;
export const recoveryMaxSize = 1_000_000;
export type RecoveryScope = { trainerId: string; programId: string; versionId: string };
export type DraftRecovery = {
  schema: 1;
  scope: RecoveryScope;
  savedAt: number;
  revision: string | null;
  title: string;
  base: DraftSchedule;
  working: DraftSchedule;
};
export function recoveryKey(scope: RecoveryScope) {
  return draftRecoveryPrefix + [scope.trainerId, scope.programId, scope.versionId].join(':');
}
function readProjection(value: unknown, scope: RecoveryScope): DraftSchedule | null {
  // Reuse the strict server projection parser, converting local numeric
  // decimals back to their wire representation. Exact comparison rejects
  // extra properties, malformed fields and unexpected normalization.
  try {
    const schedule = value as DraftSchedule;
    const workouts = schedule.days.map((day) => ({
      ...day,
      versionId: scope.versionId,
      exercises: day.exercises.map((ex, sortOrder) => ({
        ...ex,
        workoutId: day.id,
        sortOrder,
        sets: ex.sets.map((set) => ({
          ...set,
          programExerciseId: ex.id,
          ...Object.fromEntries(
            setNumberFields
              .filter((field) => setNumberRules[field][2] > 0 && set[field] !== null)
              .map((field) => [field, String(set[field])]),
          ),
        })),
      })),
    }));
    const parsed = parseDraftSchedule(
      { ...schedule, status: 'DRAFT', workouts },
      scope.programId,
      scope.versionId,
    );
    return parsed && sameSchedule(parsed, schedule) ? parsed : null;
  } catch {
    return null;
  }
}
export function parseRecovery(
  raw: string,
  scope: RecoveryScope,
  now = Date.now(),
): DraftRecovery | null {
  if (raw.length > recoveryMaxSize) return null;
  try {
    const data = JSON.parse(raw) as DraftRecovery;
    if (
      data.schema !== 1 ||
      !Object.values(scope).every(isProgramUuid) ||
      data.scope.trainerId !== scope.trainerId ||
      data.scope.programId !== scope.programId ||
      data.scope.versionId !== scope.versionId ||
      !Number.isSafeInteger(data.savedAt) ||
      data.savedAt > now ||
      now - data.savedAt > recoveryMaxAge ||
      !(data.revision === null || isDraftRevision(data.revision)) ||
      typeof data.title !== 'string' ||
      data.title.trim().length < 2 ||
      data.title.length > 120
    )
      return null;
    const base = readProjection(data.base, scope),
      working = readProjection(data.working, scope);
    if (!base || !working) return null;
    const plan = planDraftStructure(base, working);
    if (plan.kind !== 'ready' || plan.changes.length === 0) return null;
    return { ...data, scope, base, working };
  } catch {
    return null;
  }
}
export function encodeRecovery(record: DraftRecovery): string | null {
  try {
    const raw = JSON.stringify(record);
    return parseRecovery(raw, record.scope, record.savedAt) ? raw : null;
  } catch {
    return null;
  }
}
export type RecoveryReview =
  | { kind: 'restorable' | 'merged'; working: DraftSchedule }
  | { kind: 'already_saved' | 'conflict' };
function target(
  schedule: DraftSchedule,
  change: ContentChange,
): Record<string, unknown> | undefined {
  const day = schedule.days.find((row) => row.id === change.workoutId);
  if (change.kind === 'workout') return day;
  const ex = day?.exercises.find((row) => row.id === change.exerciseId);
  if (change.kind === 'exercise') return ex;
  return ex?.sets.find((row) => row.id === change.setId);
}
/** Only rebase field-only changes whose old values still match or were already
 * applied. A diverged structural command is never automatically replayed. */
export function reviewRecovery(record: DraftRecovery, fresh: DraftContent): RecoveryReview {
  if (record.base.id !== fresh.schedule.id || record.base.programId !== fresh.schedule.programId)
    return { kind: 'conflict' };
  if (sameSchedule(record.working, fresh.schedule)) return { kind: 'already_saved' };
  const plan = planDraftStructure(record.base, record.working);
  if (plan.kind !== 'ready') return { kind: 'conflict' };
  const structural = plan.changes.some(
    (change) => change.kind !== 'workout' && change.kind !== 'exercise' && change.kind !== 'set',
  );
  if (sameSchedule(record.base, fresh.schedule) && record.title === fresh.title) {
    if (structural && record.revision !== fresh.revision) return { kind: 'conflict' };
    return { kind: 'restorable', working: record.working };
  }
  let working = fresh.schedule;
  for (const change of plan.changes) {
    if (change.kind !== 'workout' && change.kind !== 'exercise' && change.kind !== 'set')
      return { kind: 'conflict' };
    const old = target(record.base, change),
      current = target(fresh.schedule, change);
    if (!old || !current) return { kind: 'conflict' };
    for (const [key, value] of Object.entries(change.values)) {
      if (current[key] !== old[key] && current[key] !== value) return { kind: 'conflict' };
    }
    working = applyContentChange(working, change);
  }
  const rebased = planDraftStructure(fresh.schedule, working);
  return rebased.kind !== 'ready'
    ? { kind: 'conflict' }
    : rebased.changes.length === 0
      ? { kind: 'already_saved' }
      : { kind: 'merged', working };
}

/** Compare-and-check is best effort across tabs; the API revision remains the
 * authoritative concurrency guard. Never replace a backup we did not read. */
export function updateRecovery(
  storage: Storage,
  key: string,
  expected: string | null,
  next: string | null,
): boolean {
  try {
    if (storage.getItem(key) !== expected) return false;
    if (next === null) storage.removeItem(key);
    else storage.setItem(key, next);
    return true;
  } catch {
    return false;
  }
}
