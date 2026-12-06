import { parseDraftSchedule, type DraftSchedule } from './program-draft-schedule';

export type DraftContent = { revision: string; schedule: DraftSchedule; title: string };

export function isDraftRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export function parseDraftContent(
  value: unknown,
  programId: string,
  versionId: string,
): DraftContent | null {
  if (!value || typeof value !== 'object') return null;
  const { revision, version } = value as { revision?: unknown; version?: unknown };
  if (!isDraftRevision(revision) || !version || typeof version !== 'object') return null;
  const schedule = parseDraftSchedule(version, programId, versionId);
  const { title } = version as { title?: unknown };
  if (!schedule || typeof title !== 'string' || title.trim().length < 2 || title.length > 120)
    return null;
  return { revision, schedule, title };
}
