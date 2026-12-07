import { z } from 'zod';
import {
  uuid,
  revision,
  templateExercise,
  validPrescription,
  receivedPage,
} from './received-template';

const instant = z.iso.datetime({ offset: false });
const dates = { createdAt: instant, updatedAt: instant, archivedAt: instant.nullable() };
const title = z
  .string()
  .min(2)
  .max(120)
  .refine((v) => v.trim().length >= 2);
const sortOrder = z.number().int().min(0).max(2147483647);
export const folderSchema = z.object({ id: uuid, name: title, sortOrder, ...dates });
export const summarySchema = z.object({
  id: uuid,
  folderId: uuid.nullable(),
  title,
  notes: z.string().max(5000).nullable(),
  sortOrder,
  ...dates,
});
const snapshotSchema = z.object({
  revision,
  template: summarySchema.extend({ exercises: z.array(templateExercise).max(40) }),
});
export type OwnFolder = z.infer<typeof folderSchema>;
export type OwnSummary = z.infer<typeof summarySchema>;
export type OwnSnapshot = z.infer<typeof snapshotSchema>;
export type LibraryStatus = 'active' | 'archived';
export type LibraryQuery = {
  folderId: string | null;
  folderStatus: LibraryStatus;
  folderPage: number;
  status: LibraryStatus;
  page: number;
};
export type LibraryPage<T> = { data: T[]; total: number; totalPages: number };
export const ownLibraryPath = '/workouts/my-templates';
export function parseOwnQuery(raw: Record<string, unknown>): LibraryQuery | null {
  const folder = uuid.safeParse(raw.folderId);
  if (raw.folderId !== undefined && !folder.success) return null;
  const folderStatus = raw.folderStatus === 'archived' ? 'archived' : 'active';
  return {
    folderId: folder.success ? folder.data : null,
    folderStatus,
    folderPage: folderStatus === 'active' ? 1 : receivedPage(raw.folderPage),
    status: raw.status === 'archived' ? 'archived' : 'active',
    page: receivedPage(raw.page),
  };
}
export function ownLibraryHref(query: LibraryQuery) {
  const params = new URLSearchParams();
  if (query.folderId) params.set('folderId', query.folderId);
  if (query.folderStatus === 'archived') params.set('folderStatus', 'archived');
  if (query.folderPage > 1) params.set('folderPage', String(query.folderPage));
  if (query.status === 'archived') params.set('status', 'archived');
  if (query.page > 1) params.set('page', String(query.page));
  return ownLibraryPath + (params.size ? '?' + params.toString() : '');
}
export function parseOwnSnapshot(value: unknown, id: string): OwnSnapshot | null {
  const parsed = snapshotSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.template.id !== id ||
    !validPrescription(parsed.data.template.exercises, false)
  )
    return null;
  return parsed.data;
}
export function canApplyOwn(snapshot: OwnSnapshot) {
  return (
    snapshot.template.archivedAt === null && validPrescription(snapshot.template.exercises, true)
  );
}
const metaSchema = z.object({
  total: z.number().int().nonnegative(),
  skip: z.number().int().nonnegative(),
  take: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
});
export function parseOwnPage<
  T extends { id: string; sortOrder: number; archivedAt: string | null },
>(
  value: unknown,
  page: number,
  limit: number,
  status: LibraryStatus,
  schema: z.ZodType<T>,
): LibraryPage<T> | null {
  const parsed = z.object({ data: z.array(schema).max(limit), meta: metaSchema }).safeParse(value);
  if (!parsed.success) return null;
  const { data, meta } = parsed.data;
  if (
    meta.skip !== (page - 1) * limit ||
    meta.take !== limit ||
    meta.totalPages !== Math.ceil(meta.total / limit) ||
    data.length !== Math.min(limit, Math.max(0, meta.total - meta.skip))
  )
    return null;
  const ids = new Set<string>();
  for (const [i, row] of data.entries()) {
    if (
      ids.has(row.id.toLowerCase()) ||
      (row.archivedAt === null) !== (status === 'active') ||
      (i > 0 && row.sortOrder < data[i - 1]!.sortOrder)
    )
      return null;
    ids.add(row.id.toLowerCase());
  }
  return { data, total: meta.total, totalPages: Math.min(10000, meta.totalPages) };
}
