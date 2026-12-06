import { isProgramUuid } from './program-draft-schedule';

export type ProgramVersionSummary = {
  id: string;
  programId: string;
  version: number;
  title: string;
  status: 'DRAFT' | 'PUBLISHED';
  publishedAt: string | null;
};

export function parseProgramVersion(
  value: unknown,
  programId: string,
): ProgramVersionSummary | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<ProgramVersionSummary>;
  if (
    !isProgramUuid(row.id) ||
    row.programId !== programId ||
    typeof row.version !== 'number' ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1 ||
    row.version > 2147483647 ||
    typeof row.title !== 'string' ||
    !row.title.trim() ||
    (row.status !== 'DRAFT' && row.status !== 'PUBLISHED') ||
    (row.status === 'DRAFT'
      ? row.publishedAt !== null
      : typeof row.publishedAt !== 'string' || !Number.isFinite(Date.parse(row.publishedAt)))
  )
    return null;
  return {
    id: row.id,
    programId,
    version: row.version,
    title: row.title,
    status: row.status,
    publishedAt: row.publishedAt!,
  };
}
