import { renderHook } from '@testing-library/react-native';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorkoutDetailsQuery } from '@/features/workouts/model/workout-details-query';
import { accountQueryKeys } from '@/shared/api/query-client';

const { get, signOut, useQuery, getScopedApi } = vi.hoisted(() => ({
  get: vi.fn(),
  signOut: vi.fn(),
  useQuery:
    vi.fn<
      (options: { queryFn: (context: { signal: AbortSignal }) => Promise<unknown> }) => object
    >(),
  getScopedApi: vi.fn(),
}));
let client: QueryClient;
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery,
  useQueryClient: () => client,
}));
vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({ account: { id: 'athlete-a' }, getScopedApi, signOut }),
}));
const owner = 'athlete-a';
const id = 'workout-a';
const markerKey = accountQueryKeys.me(owner);
const readKey = accountQueryKeys.workoutDetailRead(owner, id);
const data = { id, athleteId: owner, title: 'Back', status: 'PLANNED', exercises: [] };

async function read(signal: AbortSignal) {
  const { unmount } = await renderHook(() => useWorkoutDetailsQuery(id));
  await unmount();
  const options = useQuery.mock.lastCall?.[0];
  if (!options) throw new Error('Expected workout detail query');
  return options.queryFn({ signal });
}
beforeEach(() => {
  client = new QueryClient();
  client.setQueryData(markerKey, { id: owner });
  client.setQueryData(readKey, 5);
  get.mockReset();
  signOut.mockReset();
  useQuery.mockReset().mockReturnValue({});
  getScopedApi
    .mockReset()
    .mockImplementation((current: () => boolean) => (current() ? { GET: get } : null));
});
afterEach(() => client.clear());

describe('versioned mobile workout details', () => {
  it.each([200, 404])('counts a successful canonical read exactly once (%i)', async (status) => {
    const { signal } = new AbortController();
    const options = { params: { path: { id } }, signal };
    if (status === 404)
      get.mockResolvedValueOnce({
        response: { status },
        error: { message: 'Cannot GET /v1/workouts/' + id },
      });
    get.mockResolvedValueOnce({ response: { status: 200 }, data });
    await expect(read(signal)).resolves.toEqual(data);
    expect(get.mock.calls).toEqual(
      status === 404
        ? [
            ['/v1/workouts/{id}', options],
            ['/workouts/{id}', options],
          ]
        : [['/v1/workouts/{id}', options]],
    );
    expect(client.getQueryData(readKey)).toBe(6);
  });
  it.each([401, 403, 404, 429, 503])(
    'preserves HTTP %i without a fallback or read proof',
    async (status) => {
      get.mockResolvedValueOnce({ response: { status } });
      await expect(read(new AbortController().signal)).rejects.toThrow();
      expect(get).toHaveBeenCalledOnce();
      expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
      expect(client.getQueryData(readKey)).toBe(5);
    },
  );
  it.each([
    { id: 'other' },
    { athleteId: 'other' },
    { exercises: null },
    { status: 'invalid' },
    { exercises: [null] },
    { exercises: [{ id: 'bench', sets: [null] }] },
    { exercises: [{ id: 'bench', sets: [{ id: 'set-1', status: 'INVALID' }] }] },
  ])('rejects an unrelated or invalid GET before it can unlock writes %#', async (patch) => {
    get.mockResolvedValueOnce({ response: { status: 200 }, data: { ...data, ...patch } });
    await expect(read(new AbortController().signal)).rejects.toThrow();
    expect(client.getQueryData(readKey)).toBe(5);
  });
  it.each([
    { id: 'set-1', status: 'PENDING', workoutExerciseId: 'bench' },
    { id: 'set-1', status: 'PENDING', workoutExerciseId: 'other', revision: 1 },
    { id: 'set-1', status: 'PENDING', workoutExerciseId: 'bench', revision: -1 },
    { id: 'set-1', status: 'PENDING', workoutExerciseId: 'bench', revision: 1.5 },
    { id: 'set-1', status: 'PENDING', workoutExerciseId: 'bench', revision: '1' },
    {
      id: 'set-1',
      status: 'PENDING',
      workoutExerciseId: 'bench',
      revision: Number.MAX_SAFE_INTEGER + 1,
    },
  ])('does not count a GET with an invalid set identity or revision %#', async (set) => {
    get.mockResolvedValueOnce({
      response: { status: 200 },
      data: { ...data, exercises: [{ id: 'bench', sets: [set] }] },
    });
    await expect(read(new AbortController().signal)).rejects.toThrow();
    expect(client.getQueryData(readKey)).toBe(5);
    expect(get).toHaveBeenCalledOnce();
  });

  it('counts a GET with set revisions and matching parent identities', async () => {
    const details = {
      ...data,
      exercises: [
        {
          id: 'bench',
          sets: [
            { id: 'one', workoutExerciseId: 'bench', revision: 0, status: 'PENDING' },
            { id: 'two', workoutExerciseId: 'bench', revision: 2, status: 'SKIPPED' },
          ],
        },
      ],
    };
    get.mockResolvedValueOnce({ response: { status: 200 }, data: details });
    await expect(read(new AbortController().signal)).resolves.toEqual(details);
    expect(client.getQueryData(readKey)).toBe(6);
  });

  it('does not fall back after cancellation', async () => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 404 } };
    });
    await expect(read(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).toHaveBeenCalledOnce();
    expect(client.getQueryData(readKey)).toBe(5);
  });
  it.each([200, 401, 404])(
    'rejects stale HTTP %i after same-account replacement',
    async (status) => {
      get.mockImplementationOnce(async () => {
        client.clear();
        client.setQueryData(markerKey, { id: owner });
        client.setQueryData(readKey, 1);
        return { response: { status }, data };
      });
      await expect(read(new AbortController().signal)).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(get).toHaveBeenCalledOnce();
      expect(signOut).not.toHaveBeenCalled();
      expect(client.getQueryData(readKey)).toBe(1);
    },
  );
});
