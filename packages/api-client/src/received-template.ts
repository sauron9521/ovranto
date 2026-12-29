import { z } from 'zod';
import type { operations } from './generated/schema.js';

export const uuid = z.string().uuid();
export const revision = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime({ offset: false });
const notes = z.string().max(5000).nullable();
const integer = (min: number, max: number) => z.number().int().min(min).max(max).nullable();
const decimal = (min: number, max: number, places: number) =>
  z
    .string()
    .regex(new RegExp('^\\d+(?:\\.\\d{1,' + places + '})?$'))
    .refine((value) => Number(value) >= min && Number(value) <= max)
    .nullable();
const set = z.object({
  id: uuid,
  setNumber: z.number().int().min(1).max(50),
  setType: z.enum(['WARMUP', 'WORKING', 'DROP_SET', 'AMRAP']),
  plannedReps: integer(1, 1000),
  plannedWeightKg: decimal(0, 999999.99, 2),
  plannedDurationSeconds: integer(1, 604800),
  plannedDistanceMeters: decimal(0, 99999999.99, 2),
  restSeconds: integer(0, 86400),
  targetRpe: decimal(1, 10, 1),
  targetRir: integer(0, 10),
  notes,
});
export const templateExercise = z.object({
  id: uuid,
  exerciseId: uuid,
  exerciseNameSnapshot: z.string().min(1).max(120),
  exerciseTypeSnapshot: z.enum(['STRENGTH', 'CARDIO', 'MOBILITY', 'PLYOMETRIC', 'OTHER']),
  sortOrder: z.number().int().nonnegative(),
  notes,
  sets: z.array(set).max(50),
});
const content = z.object({
  shareId: uuid,
  revision,
  title: z.string().min(2).max(120),
  notes,
  exercises: z.array(templateExercise).min(1).max(40),
});
export type ReceivedTemplate =
  operations['TemplateSharesController_content_v1']['responses'][200]['content']['application/json'];
export function parseReceivedTemplate(value: unknown, id: string): ReceivedTemplate | null {
  const result = content.safeParse(value);
  if (!result.success || result.data.shareId !== id) return null;
  return validPrescription(result.data.exercises, true) ? result.data : null;
}
export function validPrescription(exercises: ReceivedTemplate['exercises'], complete: boolean) {
  if (complete && !exercises.length) return false;
  const ids = new Set<string>();
  let total = 0;
  for (const [i, ex] of exercises.entries()) {
    if ((complete && !ex.sets.length) || ex.sortOrder !== i || ids.has(ex.id.toLowerCase()))
      return false;
    ids.add(ex.id.toLowerCase());
    for (const [j, s] of ex.sets.entries()) {
      if (s.setNumber !== j + 1 || ids.has(s.id.toLowerCase()) || ++total > 200) return false;
      ids.add(s.id.toLowerCase());
    }
  }
  return true;
}
const receipt = z.object({
  id: uuid,
  templateId: uuid,
  relationshipId: uuid,
  trainerId: uuid,
  athleteId: uuid,
  revision,
  grantedAt: instant,
  revokedAt: instant.nullable(),
  revokedById: uuid.nullable(),
});
export type ReceivedShare = z.infer<typeof receipt>;
/**
 * Validate consistency among already parsed receipts on one page.
 * Mirrors the existing composite resource references and open-share uniqueness,
 * not authorization or evidence that an unrevoked receipt is usable.
 */
export function hasConsistentTemplateSharePage(
  rows: readonly Pick<
    ReceivedShare,
    'templateId' | 'relationshipId' | 'trainerId' | 'athleteId' | 'revokedAt'
  >[],
): boolean {
  const templateOwners = new Map<string, string>();
  const relationshipParticipants = new Map<string, string>();
  const openPairs = new Set<string>();
  for (const row of rows) {
    const template = row.templateId.toLowerCase();
    const relationship = row.relationshipId.toLowerCase();
    const trainer = row.trainerId.toLowerCase();
    const athlete = row.athleteId.toLowerCase();
    const participants = trainer + ':' + athlete;
    const pair = template + ':' + relationship;
    if (
      trainer === athlete ||
      (templateOwners.has(template) && templateOwners.get(template) !== trainer) ||
      (relationshipParticipants.has(relationship) &&
        relationshipParticipants.get(relationship) !== participants) ||
      (row.revokedAt === null && openPairs.has(pair))
    )
      return false;
    templateOwners.set(template, trainer);
    relationshipParticipants.set(relationship, participants);
    if (row.revokedAt === null) openPairs.add(pair);
  }
  return true;
}
const receiptPage = z.object({
  data: z.array(receipt).max(20),
  meta: z.object({
    total: z.number().int().nonnegative(),
    skip: z.number().int().nonnegative(),
    take: z.literal(20),
    totalPages: z.number().int().nonnegative(),
  }),
});
export function parseReceivedShares(value: unknown, actorId: string, page: number) {
  const parsed = receiptPage.safeParse(value);
  if (!parsed.success) return null;
  const { data, meta } = parsed.data;
  if (
    meta.skip !== (page - 1) * 20 ||
    meta.totalPages !== Math.ceil(meta.total / 20) ||
    data.length !== Math.min(20, Math.max(0, meta.total - meta.skip))
  )
    return null;
  const ids = new Set<string>();
  for (const [i, row] of data.entries()) {
    if (
      row.athleteId !== actorId ||
      row.trainerId === actorId ||
      ids.has(row.id.toLowerCase()) ||
      (row.revokedAt === null && row.revokedById !== null) ||
      (row.revokedAt !== null &&
        (!row.revokedById || Date.parse(row.revokedAt) < Date.parse(row.grantedAt))) ||
      (row.revokedById !== null &&
        row.revokedById !== row.trainerId &&
        row.revokedById !== row.athleteId) ||
      (i > 0 && Date.parse(row.grantedAt) > Date.parse(data[i - 1]!.grantedAt))
    )
      return null;
    ids.add(row.id.toLowerCase());
  }
  if (!hasConsistentTemplateSharePage(data)) return null;
  return { data, total: meta.total, totalPages: Math.min(10000, meta.totalPages) };
}
export function receivedPage(value: unknown) {
  return typeof value === 'string' && /^[1-9][0-9]{0,4}$/.test(value) && Number(value) <= 10000
    ? Number(value)
    : 1;
}
