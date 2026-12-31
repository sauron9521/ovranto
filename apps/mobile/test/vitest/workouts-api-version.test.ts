import { renderHook } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorkoutsQuery } from '@/features/workouts/model/workouts-query';

const { get, signOut, useInfiniteQuery } = vi.hoisted(() => ({
  get: vi.fn(),
  signOut: vi.fn(),
  useInfiniteQuery:
    vi.fn<
      (options: {
        queryFn: (context: { signal: AbortSignal; pageParam: number }) => Promise<unknown>;
      }) => void
    >(),
}));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useInfiniteQuery,
  useQueryClient: () => ({ getQueryState: () => undefined, resetQueries: vi.fn() }),
}));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'athlete' },
    getApi: () => ({ GET: get }),
    signOut,
  }),
}));

async function read(signal: AbortSignal) {
  const { unmount } = await renderHook(() => useWorkoutsQuery('PLANNED'));
  await unmount();
  const options = useInfiniteQuery.mock.lastCall?.[0];
  if (!options) throw new Error('Expected a workout list query');
  return options.queryFn({ signal, pageParam: 2 });
}

beforeEach(() => {
  get.mockReset();
  signOut.mockReset();
  useInfiniteQuery.mockClear();
});

describe('versioned workout list reads', () => {
  it.each([200, 404])('prefers v1, allowing fallback only after 404 (%i)', async (status) => {
    const { signal } = new AbortController();
    const options = {
      params: { query: { page: 2, limit: 20, view: 'summary', status: 'PLANNED' } },
      signal,
    };
    const data = { data: [], meta: { total: 0 } };
    if (status === 404)
      get.mockResolvedValueOnce({
        response: { status },
        error: { message: 'Cannot GET /v1/workouts' },
      });
    get.mockResolvedValueOnce({ response: { status: 200 }, data });
    await expect(read(signal)).resolves.toEqual(data);
    expect(get.mock.calls).toEqual(
      status === 404
        ? [
            ['/v1/workouts', options],
            ['/workouts', options],
          ]
        : [['/v1/workouts', options]],
    );
  });

  it.each([401, 403, 404, 429, 500])(
    'preserves the existing HTTP %i error path',
    async (status) => {
      get.mockResolvedValueOnce({ response: { status } });
      await expect(read(new AbortController().signal)).rejects.toThrow();
      expect(get).toHaveBeenCalledOnce();
      expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    },
  );

  it('does not sign out or fall back when a cancelled read returns 401', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 401 } };
    });
    await expect(read(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).toHaveBeenCalledOnce();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('does not fall back after cancellation', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 404 } };
    });
    await expect(read(controller.signal)).rejects.toThrow();
    expect(get).toHaveBeenCalledOnce();
  });
});
