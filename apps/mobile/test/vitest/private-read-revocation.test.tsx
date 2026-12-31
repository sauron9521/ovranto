import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useProgramAssignments } from '@/features/programs/model/program-assignments-query';
import { useTrainerAthletes } from '@/features/trainer-athletes/model/trainer-athletes-query';
import { useWorkoutsQuery } from '@/features/workouts/model/workouts-query';
import { accountQueryKeys } from '@/shared/api/query-client';
import { MobileAccessDeniedError } from '@/shared/api/api-error-policy';

const { get, signOut } = vi.hoisted(() => ({ get: vi.fn(), signOut: vi.fn() }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'account' },
    capabilities: { athlete: true, trainer: true, admin: false },
    getApi: () => ({ GET: get }),
    signOut,
  }),
}));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: vi.fn(),
  randomUUID: vi.fn(),
}));
vi.mock('@/features/programs/model/program-workout-attempt-storage', () => ({
  programWorkoutAttemptStorage: { read: vi.fn(), write: vi.fn(), remove: vi.fn() },
}));
const page = { data: [], meta: { totalPages: 2, total: 21, take: 20, skip: 0 } };
beforeEach(() => vi.resetAllMocks());

it.each([
  { name: 'programs', hook: useProgramAssignments },
  { name: 'relationships', hook: useTrainerAthletes },
])(
  '$name retains the denial in the real query cache through remount and failed refresh',
  async ({ hook }) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    // Both hooks have the same infinite-query lifecycle; use a narrowed view of
    // their shared observable state rather than the different response types.
    const useRead = () => {
      const query = hook();
      return {
        data: query.data,
        error: query.error,
        isSuccess: query.isSuccess,
        fetchNextPage: query.fetchNextPage,
        refetch: query.refetch,
      };
    };
    get.mockResolvedValueOnce({ response: { status: 200 }, data: page });
    const view = await renderHook(useRead, { wrapper });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    get.mockResolvedValueOnce({ response: { status: 403 } });
    await act(async () => {
      await view.result.current.fetchNextPage();
    });
    await waitFor(() => expect(view.result.current.error).toBeInstanceOf(MobileAccessDeniedError));
    expect(view.result.current.data).toBeDefined();
    await view.unmount();
    const reopened = await renderHook(useRead, { wrapper });
    expect(reopened.result.current.error).toBeInstanceOf(MobileAccessDeniedError);
    get.mockResolvedValueOnce({ response: { status: 500 } });
    await act(async () => {
      await reopened.result.current.refetch();
    });
    await waitFor(() =>
      expect(reopened.result.current.error).toBeInstanceOf(MobileAccessDeniedError),
    );
    expect(get).toHaveBeenCalledTimes(3);
    get.mockResolvedValueOnce({
      response: { status: 200 },
      data: { ...page, meta: { ...page.meta, totalPages: 1 } },
    });
    await act(async () => {
      await reopened.result.current.refetch();
    });
    await waitFor(() => expect(reopened.result.current.isSuccess).toBe(true));
    expect(reopened.result.current.error).toBeNull();
    expect(get).toHaveBeenCalledTimes(4);
    expect(signOut).not.toHaveBeenCalled();
    await reopened.unmount();
    client.clear();
  },
);

it('evicts cached sibling workout filters and retains denial across failed refreshes', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const scope = accountQueryKeys.workouts('account');
  const siblingKey = [...scope, 'PLANNED'];
  const otherOwnerKey = [...accountQueryKeys.workouts('other'), 'PLANNED'];
  const cached = { pages: [page], pageParams: [1] };
  client.setQueryData(siblingKey, cached);
  client.setQueryData(otherOwnerKey, cached);
  get.mockResolvedValueOnce({ response: { status: 200 }, data: page });
  const view = await renderHook(() => useWorkoutsQuery(), { wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  get.mockResolvedValueOnce({ response: { status: 403 } });
  await act(async () => {
    await view.result.current.fetchNextPage();
  });
  await waitFor(() => expect(view.result.current.error).toBeInstanceOf(MobileAccessDeniedError));
  expect(client.getQueryData(siblingKey)).toBeUndefined();
  expect(client.getQueryData(otherOwnerKey)).toEqual(cached);
  await view.unmount();

  const reopened = await renderHook(() => useWorkoutsQuery(), { wrapper });
  expect(reopened.result.current.error).toBeInstanceOf(MobileAccessDeniedError);
  get.mockResolvedValueOnce({ response: { status: 500 } });
  await act(async () => {
    await reopened.result.current.refetch();
  });
  expect(reopened.result.current.error).toBeInstanceOf(MobileAccessDeniedError);
  expect(get).toHaveBeenCalledTimes(3);
  get.mockResolvedValueOnce({
    response: { status: 200 },
    data: { ...page, meta: { ...page.meta, totalPages: 1 } },
  });
  await act(async () => {
    await reopened.result.current.refetch();
  });
  await waitFor(() => expect(reopened.result.current.isSuccess).toBe(true));
  expect(reopened.result.current.error).toBeNull();
  expect(get).toHaveBeenCalledTimes(4);
  await reopened.unmount();
  client.clear();
});
