import {
  MobileAccessDeniedError,
  MobileReadHttpError,
  MobileSessionExpiredError,
} from '@/shared/api/api-error-policy';
import { renderHook } from '@testing-library/react-native';
import { beforeEach, expect, it, vi } from 'vitest';

import {
  useProgramAssignment,
  useProgramAssignments,
} from '@/features/programs/model/program-assignments-query';

const { get, signOut, capture, getQueryState } = vi.hoisted(() => ({
  get: vi.fn(),
  getQueryState: vi.fn(),
  signOut: vi.fn(),
  capture:
    vi.fn<
      (options: {
        queryFn: (input: { signal: AbortSignal; pageParam: number }) => Promise<unknown>;
        retry: (count: number, error: Error) => boolean;
      }) => void
    >(),
}));

vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: capture,
  useQueryClient: () => ({ getQueryState }),
  useInfiniteQuery: capture,
}));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: vi.fn(),
  randomUUID: vi.fn(),
}));
vi.mock('@/features/programs/model/program-workout-attempt-storage', () => ({
  programWorkoutAttemptStorage: { read: vi.fn(), write: vi.fn(), remove: vi.fn() },
}));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'athlete' },
    capabilities: { athlete: true },
    getApi: () => ({ GET: get }),
    signOut,
  }),
}));

const id = '00000000-0000-4000-8000-000000000001';
const list = '/training-programs/assignments';
const detail = list + '/{assignmentId}';
const missingRoute = { message: 'Cannot GET /v1' + list + '/' + id };

async function read(useQueryHook: () => unknown, signal: AbortSignal) {
  const { unmount } = await renderHook(useQueryHook);
  await unmount();
  const options = capture.mock.lastCall?.[0];
  if (!options) throw new Error('Expected an assignment query.');
  return options.queryFn({ signal, pageParam: 2 });
}

beforeEach(() => {
  get.mockReset();
  getQueryState.mockReset();
  signOut.mockReset();
  capture.mockClear();
});

it('preserves page and filters when the old API lacks the versioned list', async () => {
  const { signal } = new AbortController();
  const data = { data: [], meta: { totalPages: 2 } };
  get
    .mockResolvedValueOnce({
      response: { status: 404 },
      error: { message: 'Cannot GET /v1' + list },
    })
    .mockResolvedValueOnce({ response: { status: 200 }, data });
  await expect(read(useProgramAssignments, signal)).resolves.toEqual(data);
  const options = {
    params: { query: { page: 2, limit: 20, status: 'ACTIVE', view: 'summary' } },
    signal,
  };
  expect(get.mock.calls).toEqual([
    ['/v1' + list, options],
    [list, options],
  ]);
});

function useDetail() {
  return useProgramAssignment(id);
}

it('preserves the assignment ID when the older API reports the detail route missing', async () => {
  const { signal } = new AbortController();
  get
    .mockResolvedValueOnce({ response: { status: 404 }, error: missingRoute })
    .mockResolvedValueOnce({ response: { status: 200 }, data: { id } });
  await expect(read(useDetail, signal)).resolves.toEqual({ id });
  const options = { params: { path: { assignmentId: id } }, signal };
  expect(get.mock.calls).toEqual([
    ['/v1' + detail, options],
    [detail, options],
  ]);
});

it.each([401, 403, 404, 429])('does not fall back on assignment HTTP %i', async (status) => {
  get.mockResolvedValueOnce({ response: { status }, error: { message: 'Assignment not found' } });
  await expect(read(useDetail, new AbortController().signal)).rejects.toThrow();
  expect(get).toHaveBeenCalledOnce();
  expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});

it('does not send a legacy detail request after cancellation', async () => {
  const controller = new AbortController();
  get.mockImplementationOnce(async () => {
    controller.abort();
    return { response: { status: 404 }, error: missingRoute };
  });
  await expect(read(useDetail, controller.signal)).rejects.toThrow();
  expect(get).toHaveBeenCalledOnce();
});

it.each([useProgramAssignments, useDetail])(
  'preserves denial and retry policy in reads',
  async (hook) => {
    for (const [status, type] of [
      [401, MobileSessionExpiredError],
      [403, MobileAccessDeniedError],
      [404, MobileReadHttpError],
    ] as const) {
      get.mockClear();
      signOut.mockClear();
      get.mockResolvedValueOnce({
        response: { status },
        error: { message: 'private server string' },
      });
      const error = await read(hook, new AbortController().signal).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(type);
      expect(capture.mock.lastCall?.[0].retry(0, error as Error)).toBe(false);
      expect(get).toHaveBeenCalledOnce();
      expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    }
  },
);

it.each([useProgramAssignments, useDetail])(
  'does not sign out on a late cancelled 401',
  async (hook) => {
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
      controller.abort();
      return { response: { status: 401 } };
    });
    await expect(read(hook, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(signOut).not.toHaveBeenCalled();
  },
);

it('keeps a list denial through a later failed refresh, allowing a successful read to replace it', async () => {
  const denied = new MobileAccessDeniedError();
  getQueryState.mockReturnValue({ error: denied });
  get.mockResolvedValueOnce({ response: { status: 500 } });
  await expect(read(useProgramAssignments, new AbortController().signal)).rejects.toBe(denied);
  const data = { data: [], meta: { totalPages: 0 } };
  get.mockResolvedValueOnce({ response: { status: 200 }, data });
  await expect(read(useProgramAssignments, new AbortController().signal)).resolves.toEqual(data);
});
