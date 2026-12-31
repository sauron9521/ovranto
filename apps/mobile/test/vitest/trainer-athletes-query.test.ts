import { MobileAccessDeniedError } from '@/shared/api/api-error-policy';
import { renderHook } from '@testing-library/react-native';
import { beforeEach, expect, it, vi } from 'vitest';

import { useTrainerAthletes } from '@/features/trainer-athletes/model/trainer-athletes-query';

const { get, signOut, useInfiniteQuery, getQueryState } = vi.hoisted(() => ({
  get: vi.fn(),
  getQueryState: vi.fn(),
  signOut: vi.fn(),
  useInfiniteQuery:
    vi.fn<
      (options: {
        queryFn: (context: { pageParam: number; signal: AbortSignal }) => Promise<unknown>;
      }) => void
    >(),
}));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useInfiniteQuery,
  useQueryClient: () => ({ getQueryState }),
}));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'trainer' },
    capabilities: { trainer: true, admin: false },
    getApi: () => ({ GET: get }),
    signOut,
  }),
}));

const success = { response: { status: 200 }, data: { data: [], meta: { totalPages: 2 } } };
const missingRoute = {
  response: { status: 404 },
  error: { message: 'Cannot GET /v1/trainer-athletes?page=2&limit=20&status=ACTIVE' },
};

async function readPage(signal: AbortSignal) {
  const { unmount } = await renderHook(useTrainerAthletes);
  await unmount();
  const [query] = useInfiniteQuery.mock.lastCall!;
  return query.queryFn({ pageParam: 2, signal });
}

beforeEach(() => {
  get.mockReset();
  getQueryState.mockReset();
  signOut.mockReset();
});

it('uses v1 for an active page and preserves its options and signal on legacy fallback', async () => {
  const { signal } = new AbortController();
  get.mockResolvedValueOnce(missingRoute).mockResolvedValueOnce(success);

  await expect(readPage(signal)).resolves.toEqual(success.data);
  const options = { params: { query: { page: 2, limit: 20, status: 'ACTIVE' } }, signal };
  expect(get.mock.calls).toEqual([
    ['/v1/trainer-athletes', options],
    ['/trainer-athletes', options],
  ]);
});

it.each([403, 404, 429])(
  'does not fall back after HTTP %i for a registered route',
  async (status) => {
    get.mockResolvedValueOnce({ response: { status }, error: { message: 'Request rejected' } });

    await expect(readPage(new AbortController().signal)).rejects.toThrow();
    expect(get).toHaveBeenCalledOnce();
    expect(signOut).not.toHaveBeenCalled();
  },
);

it('signs out on an active 401 without falling back', async () => {
  get.mockResolvedValueOnce({ response: { status: 401 } });

  await expect(readPage(new AbortController().signal)).rejects.toMatchObject({
    name: 'MobileSessionExpiredError',
  });
  expect(get).toHaveBeenCalledOnce();
  expect(signOut).toHaveBeenCalledOnce();
});

it('does not send the legacy read when the versioned request was cancelled', async () => {
  const controller = new AbortController();
  get.mockImplementationOnce(async () => {
    controller.abort();
    return missingRoute;
  });

  await expect(readPage(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(get).toHaveBeenCalledOnce();
  expect(signOut).not.toHaveBeenCalled();
});

it('retains a previous denial through a failed refresh and clears it on successful data', async () => {
  const denial = new MobileAccessDeniedError();
  getQueryState.mockReturnValue({ error: denial });
  get.mockResolvedValueOnce({ response: { status: 500 } });
  await expect(readPage(new AbortController().signal)).rejects.toBe(denial);
  get.mockResolvedValueOnce(success);
  await expect(readPage(new AbortController().signal)).resolves.toEqual(success.data);
});
