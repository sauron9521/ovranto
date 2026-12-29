import type { operations } from '@ovranto/api-client';
import { isProgramUuid } from './program-draft-schedule';
import { isDraftRevision } from './program-draft-content';
import { readProgramTimestamp } from './program-display-metadata';
import { templateContent, type TemplateSnapshot } from './template-editor';

export type TemplateShare =
  operations['TemplateSharesController_grant_v1']['responses'][201]['content']['application/json'];
export type ShareClient = { id: string; athleteId: string; email: string };
export const sharePageSize = 20;
export const shareClientPageSize = 8;
export function canShareTemplate(snapshot: TemplateSnapshot) {
  const content = templateContent(snapshot.draft);
  return (
    snapshot.summary.archivedAt === null &&
    isDraftRevision(snapshot.revision) &&
    !!content &&
    content.exercises.length > 0 &&
    content.exercises.every((ex) => ex.sets.length > 0)
  );
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function parseShare(value: unknown): TemplateShare | null {
  if (!record(value)) return null;
  const { id, templateId, relationshipId, trainerId, athleteId, revision, revokedById } = value;
  const grantedAt = readProgramTimestamp(value.grantedAt),
    revokedAt = value.revokedAt === null ? null : readProgramTimestamp(value.revokedAt);
  if (
    !isProgramUuid(id) ||
    !isProgramUuid(templateId) ||
    !isProgramUuid(relationshipId) ||
    !isProgramUuid(trainerId) ||
    !isProgramUuid(athleteId) ||
    trainerId.toLowerCase() === athleteId.toLowerCase() ||
    !isDraftRevision(revision) ||
    !grantedAt ||
    (value.revokedAt !== null && !revokedAt) ||
    (revokedAt === null && revokedById !== null) ||
    (revokedById !== null && revokedById !== trainerId && revokedById !== athleteId) ||
    (revokedAt !== null && revokedAt < grantedAt)
  )
    return null;
  return {
    id,
    templateId,
    relationshipId,
    trainerId,
    athleteId,
    revision,
    grantedAt,
    revokedAt,
    revokedById,
  };
}
export function parseShareClient(value: unknown, trainerId: string): ShareClient | null {
  if (
    !record(value) ||
    !isProgramUuid(value.id) ||
    !isProgramUuid(trainerId) ||
    value.trainerId !== trainerId ||
    !record(value.trainer) ||
    value.trainer.id !== trainerId ||
    !isProgramUuid(value.athleteId) ||
    value.athleteId.toLowerCase() === trainerId.toLowerCase() ||
    value.status !== 'ACTIVE' ||
    !record(value.athlete) ||
    value.athlete.id !== value.athleteId ||
    (value.athlete.role !== 'ATHLETE' && value.athlete.role !== 'TRAINER') ||
    typeof value.athlete.email !== 'string' ||
    value.athlete.email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.athlete.email)
  )
    return null;
  return { id: value.id, athleteId: value.athleteId, email: value.athlete.email };
}
export function parseSharePage<T extends { id: string }>(
  value: unknown,
  page: number,
  limit: number,
  parse: (v: unknown) => T | null,
) {
  if (!record(value) || !record(value.meta) || !Array.isArray(value.data)) return null;
  const { total, skip, take, totalPages } = value.meta;
  if (
    typeof total !== 'number' ||
    !Number.isSafeInteger(total) ||
    total < 0 ||
    skip !== (page - 1) * limit ||
    take !== limit ||
    totalPages !== Math.ceil(total / limit) ||
    value.data.length !== Math.min(limit, Math.max(0, total - (page - 1) * limit))
  )
    return null;
  const data: T[] = [],
    ids = new Set<string>();
  for (const raw of value.data) {
    const item = parse(raw);
    if (!item || ids.has(item.id.toLowerCase())) return null;
    ids.add(item.id.toLowerCase());
    data.push(item);
  }
  return { data, total, totalPages: Math.min(10000, totalPages as number) };
}
