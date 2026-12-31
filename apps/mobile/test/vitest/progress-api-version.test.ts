import { renderHook } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useExerciseProgress } from '@/features/progress/model/exercise-progress-query';
import { useWorkoutSummary } from '@/features/progress/model/workout-summary-query';

const { get, signOut, useQuery } = vi.hoisted(() => ({
  get: vi.fn(),
  signOut: vi.fn(),
  useQuery:
    vi.fn<(options: { queryFn: (context: { signal: AbortSignal }) => Promise<unknown> }) => void>(),
}));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery,
  useQueryClient: () => ({ getQueryState: () => undefined, resetQueries: vi.fn() }),
}));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'athlete' },
    capabilities: { athlete: true },
    getApi: () => ({ GET: get }),
    signOut,
  }),
}));

const exerciseId = '11111111-1111-4111-8111-111111111111';

async function readQuery(hook: () => unknown, signal: AbortSignal) {
  const { unmount } = await renderHook(hook);
  await unmount();
  const options = useQuery.mock.lastCall?.[0];
  if (!options) throw new Error('Expected a progress query');
  return options.queryFn({ signal });
}

beforeEach(() => {
  get.mockReset();
  signOut.mockReset();
  useQuery.mockClear();
});

describe.each([
  {
    path: '/workout-analytics/summary',
    useProgress: () => useWorkoutSummary('7d'),
    params: { query: { range: '7d' } },
  },
  {
    path: '/workout-analytics/exercises/{exerciseId}',
    useProgress: () => useExerciseProgress(exerciseId, '90d'),
    params: { path: { exerciseId }, query: { range: '90d' } },
  },
])('$path', ({ path, useProgress, params }) => {
  const versioned = '/v1' + path;
  const data = { daily: [] };

  it.each([200, 404])(
    'uses v1 first and falls back only on an explicit missing route (received %i)',
    async (status) => {
      const { signal } = new AbortController();
      const options = { params, signal };
      const success = { response: { status: 200 }, data };
      if (status === 404)
        get.mockResolvedValueOnce({
          response: { status },
          error: { message: 'Cannot GET ' + versioned.replace('{exerciseId}', exerciseId) },
        });
      get.mockResolvedValueOnce(success);

      await expect(readQuery(useProgress, signal)).resolves.toEqual(data);
      expect(get.mock.calls).toEqual(
        status === 404
          ? [
              [versioned, options],
              [path, options],
            ]
          : [[versioned, options]],
      );
    },
  );

  it.each([401, 403, 404, 429, 500])('keeps HTTP %i on the existing error path', async (status) => {
    const { signal } = new AbortController();
    get.mockResolvedValueOnce({ response: { status } });

    await expect(readQuery(useProgress, signal)).rejects.toThrow();
    expect(get).toHaveBeenCalledExactlyOnceWith(versioned, { params, signal });
    expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });

  it('ignores stale 401 after cancellation', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 401 } };
    });
    await expect(readQuery(useProgress, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(signOut).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledOnce();
  });

  it('does not start a fallback after cancellation', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 404 } };
    });

    await expect(readQuery(useProgress, controller.signal)).rejects.toThrow();
    expect(get).toHaveBeenCalledExactlyOnceWith(versioned, { params, signal: controller.signal });
  });
});
