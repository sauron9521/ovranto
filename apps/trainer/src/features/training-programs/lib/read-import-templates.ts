import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import {
  folderLimit,
  parseFolder,
  parseLibraryPage,
  parseTemplateSummary,
  templatePageSize,
} from '@/shared/lib/template-library';
import { parseTemplateSnapshot } from '@/shared/lib/template-editor';
import type { operations } from '@ovranto/api-client';

type CatalogRow =
  operations['ExercisesController_findOne_v1']['responses'][200]['content']['application/json'];
export class TemplateImportReadError extends Error {
  constructor(readonly kind: 'unavailable' | 'invalid' | 'limit' | 'access') {
    super(kind);
  }
}
async function read(path: string, signal: AbortSignal, send: typeof fetch): Promise<unknown> {
  const response = await send('/backend/v1/' + path, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (response.status === 401 || response.status === 403)
    throw new TemplateImportReadError('access');
  if (response.status !== 200) throw new TemplateImportReadError('unavailable');
  return response.json();
}
export async function readImportFolders(signal: AbortSignal, send: typeof fetch = fetch) {
  const rows = parseLibraryPage(
    await read('template-folders?page=1&limit=100&status=active', signal, send),
    1,
    folderLimit,
    'active',
    parseFolder,
  );
  if (!rows || rows.total > folderLimit) throw new TemplateImportReadError('unavailable');
  return rows.data;
}
export async function readImportTemplates(
  folderId: string | null,
  page: number,
  signal: AbortSignal,
  send: typeof fetch = fetch,
) {
  if (
    (folderId !== null && !isProgramUuid(folderId)) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000
  )
    throw new TemplateImportReadError('invalid');
  const params = new URLSearchParams({
    page: String(page),
    limit: String(templatePageSize),
    status: 'active',
  });
  if (folderId) params.set('folderId', folderId);
  const rows = parseLibraryPage(
    await read('workout-templates?' + params.toString(), signal, send),
    page,
    templatePageSize,
    'active',
    parseTemplateSummary,
  );
  if (!rows || rows.data.some((row) => row.folderId !== folderId))
    throw new TemplateImportReadError('unavailable');
  return rows;
}
export async function readImportTemplate(
  id: string,
  folderId: string | null,
  trainerId: string,
  signal: AbortSignal,
  send: typeof fetch = fetch,
) {
  if (!isProgramUuid(id) || !isProgramUuid(trainerId)) throw new TemplateImportReadError('invalid');
  const snapshot = parseTemplateSnapshot(await read('workout-templates/' + id, signal, send), id);
  if (!snapshot || snapshot.summary.archivedAt !== null || snapshot.summary.folderId !== folderId)
    throw new TemplateImportReadError('unavailable');
  const exercises = snapshot.draft.exercises;
  if (!exercises.length || exercises.some((ex) => !ex.sets.length))
    throw new TemplateImportReadError('invalid');
  if (1 + exercises.length + exercises.reduce((n, ex) => n + ex.sets.length, 0) > 50)
    throw new TemplateImportReadError('limit');
  const ids = [...new Set(exercises.map((ex) => ex.exerciseId))],
    names = new Map<string, string>();
  // Refresh catalog names and visibility before staging: the existing program
  // save contract creates authoritative current snapshots, not template names.
  for (let i = 0; i < ids.length; i += 4) {
    const batch = ids.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (exerciseId) => {
        const row = (await read(
          'exercises/' + exerciseId,
          signal,
          send,
        )) as Partial<CatalogRow> | null;
        if (
          !row ||
          row.id !== exerciseId ||
          typeof row.name !== 'string' ||
          !row.name.trim() ||
          row.name.length > 120 ||
          row.isArchived !== false ||
          !(
            row.source === 'GLOBAL' ||
            (row.source === 'TRAINER_CUSTOM' && row.createdById === trainerId)
          )
        )
          throw new TemplateImportReadError('invalid');
        return [exerciseId, row.name] as const;
      }),
    );
    for (const [key, name] of results) names.set(key, name);
  }
  return { snapshot, names };
}
