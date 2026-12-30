import type { operations } from '@ovranto/api-client';
import { isProgramUuid } from './program-draft-schedule';
import { readProgramTimestamp } from './program-display-metadata';

type FolderPage =
  operations['TemplateFoldersController_list_v1']['responses'][200]['content']['application/json'];
type TemplatePage =
  operations['WorkoutTemplatesController_list_v1']['responses'][200]['content']['application/json'];
export type TemplateFolder = FolderPage['data'][number];
export type TemplateSummary = TemplatePage['data'][number];
export type LibraryStatus = 'active' | 'archived';
export type LibraryQuery = {
  folderId?: string;
  folderStatus: LibraryStatus;
  folderPage: number;
  status: LibraryStatus;
  page: number;
};
export const folderLimit = 100;
export const templatePageSize = 20;

function page(value: unknown) {
  return typeof value === 'string' && /^[1-9][0-9]{0,4}$/.test(value) && Number(value) <= 10000
    ? Number(value)
    : 1;
}
export function parseLibraryQuery(raw: Record<string, unknown>): LibraryQuery {
  const folderStatus = raw.folderStatus === 'archived' ? 'archived' : 'active';
  return {
    folderId: isProgramUuid(raw.folderId) ? raw.folderId : undefined,
    folderStatus,
    folderPage: folderStatus === 'active' ? 1 : page(raw.folderPage),
    status: raw.status === 'archived' ? 'archived' : 'active',
    page: page(raw.page),
  };
}
/** Previous navigation from a validated bounded page and API page count.
 * Jump back to the last reachable page after a shrinking result set.
 */
export function previousTemplatePage(page: number, totalPages: number) {
  return Math.max(1, Math.min(page - 1, totalPages));
}
export function libraryHref(query: LibraryQuery) {
  const params = new URLSearchParams();
  if (query.folderId) params.set('folderId', query.folderId);
  if (query.folderStatus === 'archived') params.set('folderStatus', 'archived');
  if (query.folderPage > 1) params.set('folderPage', String(query.folderPage));
  if (query.status === 'archived') params.set('status', 'archived');
  if (query.page > 1) params.set('page', String(query.page));
  const value = params.toString();
  return '/workspace/templates' + (value ? '?' + value : '');
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function title(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 2 && value.length <= 120;
}
function order(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647
  );
}
function dates(value: Record<string, unknown>) {
  const createdAt = readProgramTimestamp(value.createdAt),
    updatedAt = readProgramTimestamp(value.updatedAt);
  const archivedAt = value.archivedAt === null ? null : readProgramTimestamp(value.archivedAt);
  if (!createdAt || !updatedAt || (value.archivedAt !== null && !archivedAt)) return null;
  return { createdAt, updatedAt, archivedAt };
}
export function parseFolder(value: unknown): TemplateFolder | null {
  if (!record(value) || !isProgramUuid(value.id) || !title(value.name) || !order(value.sortOrder))
    return null;
  const times = dates(value);
  if (!times) return null;
  return { id: value.id, name: value.name, sortOrder: value.sortOrder, ...times };
}
export function parseTemplateSummary(value: unknown): TemplateSummary | null {
  if (
    !record(value) ||
    !isProgramUuid(value.id) ||
    (value.folderId !== null && !isProgramUuid(value.folderId)) ||
    !title(value.title) ||
    !order(value.sortOrder) ||
    (value.notes !== null && (typeof value.notes !== 'string' || value.notes.length > 5000))
  )
    return null;
  const times = dates(value);
  if (!times) return null;
  return {
    id: value.id,
    folderId: value.folderId,
    title: value.title,
    notes: value.notes,
    sortOrder: value.sortOrder,
    ...times,
  };
}
export function parseLibraryPage<
  T extends { id: string; sortOrder: number; archivedAt: string | null },
>(
  value: unknown,
  page: number,
  limit: number,
  status: LibraryStatus,
  parse: (v: unknown) => T | null,
) {
  if (!record(value) || !Array.isArray(value.data) || !record(value.meta)) return null;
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
  const ids = new Set<string>(),
    data: T[] = [];
  for (const raw of value.data) {
    const row = parse(raw);
    if (
      !row ||
      ids.has(row.id.toLowerCase()) ||
      (row.archivedAt === null) !== (status === 'active') ||
      (data.length > 0 && row.sortOrder < data[data.length - 1]!.sortOrder)
    )
      return null;
    ids.add(row.id.toLowerCase());
    data.push(row);
  }
  return { data, total, totalPages: Math.min(10000, totalPages as number) };
}
