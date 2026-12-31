import { QueryClient } from '@tanstack/react-query';
import { accountQueryKeys } from '@/shared/api/query-client';
import { renderHook } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useExerciseFilters, useExercisesQuery } from '@/features/exercises/model/exercises-query';

const { get, signOut, useQuery, useInfiniteQuery } = vi.hoisted(() => ({
  get: vi.fn(),
  useInfiniteQuery:
    vi.fn<
      (options: {
        queryFn: (context: { signal: AbortSignal; pageParam: number }) => Promise<unknown>;
      }) => void
    >(),
  signOut: vi.fn(),
  useQuery:
    vi.fn<
      (options: {
        queryKey: readonly unknown[];
        queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
      }) => void
    >(),
}));

let client: QueryClient;
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery,
  useInfiniteQuery,
  useQueryClient: () => client,
}));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'athlete' },
    getApi: () => ({ GET: get }),
    getScopedApi: () => ({ GET: get }),
    signOut,
  }),
}));

async function readTaxonomy(resource: string, signal: AbortSignal) {
  const { unmount } = await renderHook(useExerciseFilters);
  await unmount();
  const options = useQuery.mock.calls.find(([query]) => query.queryKey.at(-1) === resource)?.[0];
  if (!options) throw new Error('Expected a taxonomy query for ' + resource);
  return options.queryFn({ signal });
}

beforeEach(() => {
  client = new QueryClient();
  client.setQueryData(accountQueryKeys.me('athlete'), { id: 'athlete' });
  get.mockReset();
  signOut.mockReset();
  useQuery.mockClear();
  useInfiniteQuery.mockClear();
});

describe.each([
  {
    resource: 'muscle-groups',
    data: [{ id: 'chest-id', name: 'Chest', slug: 'chest' }],
    error: 'Не вдалося завантажити групи м’язів.',
  },
  {
    resource: 'equipment',
    data: [{ id: 'barbell-id', name: 'Barbell', slug: 'barbell' }],
    error: 'Не вдалося завантажити обладнання.',
  },
])('$resource taxonomy', ({ resource, data }) => {
  const versionedPath = `/v1/exercises/${resource}`;
  const legacyPath = `/exercises/${resource}`;
  const success = { response: { status: 200 }, data };

  it('uses the versioned route when it is available', async () => {
    const { signal } = new AbortController();
    get.mockResolvedValueOnce(success);
    await expect(readTaxonomy(resource, signal)).resolves.toEqual(data);
    expect(get.mock.calls).toEqual([[versionedPath, { signal }]]);
  });

  it('uses the legacy route on a 404 from an older API', async () => {
    const { signal } = new AbortController();
    get
      .mockResolvedValueOnce({
        response: { status: 404 },
        error: { message: 'Cannot GET ' + versionedPath },
      })
      .mockResolvedValueOnce(success);
    await expect(readTaxonomy(resource, signal)).resolves.toEqual(data);
    expect(get.mock.calls).toEqual([
      [versionedPath, { signal }],
      [legacyPath, { signal }],
    ]);
  });

  it.each([versionedPath, legacyPath])('signs out on a 401 from %s', async (path) => {
    const { signal } = new AbortController();
    if (path === legacyPath)
      get.mockResolvedValueOnce({
        response: { status: 404 },
        error: { message: 'Cannot GET ' + versionedPath },
      });
    get.mockResolvedValueOnce({ response: { status: 401 } });

    await expect(readTaxonomy(resource, signal)).rejects.toThrow('Сесію завершено.');
    expect(signOut).toHaveBeenCalledOnce();
    expect(get.mock.calls).toEqual(
      path === legacyPath
        ? [
            [versionedPath, { signal }],
            [legacyPath, { signal }],
          ]
        : [[versionedPath, { signal }]],
    );
  });

  it.each([403, 404, 429, 500])('does not fall back on HTTP %i', async (status) => {
    const { signal } = new AbortController();
    get.mockResolvedValueOnce({ response: { status } });
    await expect(readTaxonomy(resource, signal)).rejects.toThrow();
    expect(get.mock.calls).toEqual([[versionedPath, { signal }]]);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('ignores cancelled 401 and does not sign out', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 401 } };
    });
    await expect(readTaxonomy(resource, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it('does not fall back if the query is cancelled before the 404 arrives', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 404 } };
    });

    await expect(readTaxonomy(resource, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(get.mock.calls).toEqual([[versionedPath, { signal: controller.signal }]]);
  });
});

it('retries the legacy catalog on a v1 404 with the same filters and page', async () => {
  const { unmount } = await renderHook(() =>
    useExercisesQuery({ search: 'bench', muscleGroup: 'chest', equipment: 'barbell' }),
  );
  await unmount();
  const options = useInfiniteQuery.mock.calls[0]?.[0];
  if (!options) throw new Error('Expected the exercise catalog query.');

  const page = { data: [], meta: { page: 2, limit: 20, total: 21, totalPages: 2 } };
  get
    .mockResolvedValueOnce({
      response: { status: 404 },
      error: { message: 'Cannot GET /v1/exercises' },
    })
    .mockResolvedValueOnce({
      response: { status: 200 },
      data: page,
    });
  const { signal } = new AbortController();

  await expect(options.queryFn({ signal, pageParam: 2 })).resolves.toEqual(page);
  const request = {
    signal,
    params: {
      query: { page: 2, limit: 20, search: 'bench', muscleGroup: 'chest', equipment: 'barbell' },
    },
  };
  expect(get.mock.calls).toEqual([
    ['/v1/exercises', request],
    ['/exercises', request],
  ]);
});
