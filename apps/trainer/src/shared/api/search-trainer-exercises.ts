import type { operations } from '@ovranto/api-client';

import { isProgramUuid } from '@/shared/lib/program-draft-schedule';

type Catalog =
  operations['ExercisesController_findMany_v1']['responses'][200]['content']['application/json'];
type CatalogEntry = Pick<Catalog['data'][number], 'id' | 'name'>;
const PAGE_SIZE = 12;

export async function searchTrainerExercises(
  term: string,
  page: number,
  trainerId: string,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({
    search: term,
    limit: String(PAGE_SIZE),
    page: String(page),
  });
  const response = await fetch('/backend/v1/exercises?' + params.toString(), {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
  });
  if (response.status !== 200) throw new Error('Exercise search unavailable');
  const data = (await response.json()) as Partial<Catalog> | null;
  if (
    !Array.isArray(data?.data) ||
    data.data.length > PAGE_SIZE ||
    !data.meta ||
    data.meta.take !== PAGE_SIZE ||
    data.meta.skip !== (page - 1) * PAGE_SIZE ||
    !Number.isSafeInteger(data.meta.totalPages) ||
    data.meta.totalPages < 0
  ) {
    throw new Error('Invalid exercise search result');
  }
  const items: CatalogEntry[] = [];
  const ids = new Set<string>();
  for (const row of data.data as Catalog['data']) {
    if (
      !row ||
      !isProgramUuid(row.id) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      ids.has(row.id.toLowerCase())
    ) {
      throw new Error('Invalid exercise search entry');
    }
    ids.add(row.id.toLowerCase());
    if (
      row.isArchived === false &&
      (row.source === 'GLOBAL' ||
        (row.source === 'TRAINER_CUSTOM' && row.createdById === trainerId))
    ) {
      items.push({ id: row.id, name: row.name });
    }
  }
  return { items, pages: data.meta.totalPages };
}
