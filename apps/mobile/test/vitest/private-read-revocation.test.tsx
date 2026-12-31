import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useProgramAssignments } from '@/features/programs/model/program-assignments-query';
import { useTrainerAthletes } from '@/features/trainer-athletes/model/trainer-athletes-query';
import {
  useWorkoutCalendarQuery,
  calendarQueryKey,
} from '@/features/workouts/model/workout-calendar-query';
import { useWorkoutDetailsQuery } from '@/features/workouts/model/workout-details-query';
import { useExercisesQuery } from '@/features/exercises/model/exercises-query';
import { useWorkoutsQuery } from '@/features/workouts/model/workouts-query';
import { accountQueryKeys } from '@/shared/api/query-client';
import { useWorkoutSummary } from '@/features/progress/model/workout-summary-query';
import { useExerciseProgress } from '@/features/progress/model/exercise-progress-query';
import { MobileAccessDeniedError, MobileReadHttpError } from '@/shared/api/api-error-policy';

const { get, signOut } = vi.hoisted(() => ({ get: vi.fn(), signOut: vi.fn() }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'account' },
    capabilities: { athlete: true, trainer: true, admin: false },
    getApi: () => ({ GET: get }),
    getScopedApi: () => ({ GET: get }),
    signOut,
  }),
}));
vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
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
  const calendarKey = calendarQueryKey('account', { year: 2026, month: 11 });
  client.setQueryData(calendarKey, []);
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
  expect(client.getQueryData(calendarKey)).toBeUndefined();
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

it.each([
  {
    name: 'summary role denial',
    hook: () => useWorkoutSummary('30d'),
    status: 403,
    sibling: ['account', 'account', 'workout-summary', '7d'],
    unrelated: ['account', 'account', 'exercise-progress', 'other-exercise', '90d'],
    crossScopeCleared: true,
  },
  {
    name: 'exercise role denial',
    hook: () => useExerciseProgress('exercise', '30d'),
    status: 403,
    sibling: ['account', 'account', 'exercise-progress', 'exercise', '7d'],
    unrelated: ['account', 'account', 'workout-summary', '90d'],
    crossScopeCleared: true,
  },
  {
    name: 'hidden exercise',
    hook: () => useExerciseProgress('exercise', '30d'),
    status: 404,
    sibling: ['account', 'account', 'exercise-progress', 'exercise', '7d'],
    unrelated: ['account', 'account', 'exercise-progress', 'other-exercise', '90d'],
    crossScopeCleared: false,
  },
])(
  '$name revokes only applicable cached projections and survives failed refresh',
  async ({ hook, status, sibling, unrelated, crossScopeCleared }) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const data = { daily: [] };
    const otherAccount = ['account', 'other-account', 'workout-summary', '7d'];
    const profile = ['account', 'account', 'profile'];
    for (const key of [sibling, unrelated, otherAccount, profile]) client.setQueryData(key, data);
    const useRead = () => {
      const query = hook();
      return {
        error: query.error,
        data: query.data,
        isSuccess: query.isSuccess,
        refetch: query.refetch,
      };
    };
    get.mockResolvedValueOnce({ response: { status: 200 }, data });
    const view = await renderHook(useRead, { wrapper });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    get.mockResolvedValueOnce({ response: { status } });
    await act(async () => {
      await view.result.current.refetch();
    });
    const errorType = status === 403 ? MobileAccessDeniedError : MobileReadHttpError;
    await waitFor(() => expect(view.result.current.error).toBeInstanceOf(errorType));
    expect(client.getQueryData(sibling)).toBeUndefined();
    expect(client.getQueryData(unrelated)).toEqual(crossScopeCleared ? undefined : data);
    expect(client.getQueryData(otherAccount)).toEqual(data);
    expect(client.getQueryData(profile)).toEqual(data);
    await view.unmount();
    const reopened = await renderHook(useRead, { wrapper });
    expect(reopened.result.current.error).toBeInstanceOf(errorType);
    get.mockResolvedValueOnce({ response: { status: 500 } });
    await act(async () => {
      await reopened.result.current.refetch();
    });
    expect(reopened.result.current.error).toBeInstanceOf(errorType);
    expect(get).toHaveBeenCalledTimes(3);
    get.mockResolvedValueOnce({ response: { status: 200 }, data });
    await act(async () => {
      await reopened.result.current.refetch();
    });
    await waitFor(() => expect(reopened.result.current.isSuccess).toBe(true));
    expect(reopened.result.current.error).toBeNull();
    expect(get).toHaveBeenCalledTimes(4);
    await reopened.unmount();
    client.clear();
  },
);

it('calendar denial resets list and other periods, preserving detail and other account cache', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const period = { year: 2026, month: 11 };
  const sibling = calendarQueryKey('account', { year: 2026, month: 10 });
  const list = [...accountQueryKeys.workouts('account'), 'ALL'];
  const other = calendarQueryKey('other', period);
  const detail = accountQueryKeys.workoutDetail('account', 'workout');
  const marker = accountQueryKeys.me('account');
  client.setQueryData(marker, { id: 'account' });
  for (const key of [sibling, list, other, detail]) client.setQueryData(key, []);
  get.mockResolvedValueOnce({
    response: { status: 200 },
    data: { data: [], meta: { total: 0, totalPages: 0, skip: 0, take: 100 } },
  });
  const view = await renderHook(() => useWorkoutCalendarQuery(period), { wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  get.mockResolvedValueOnce({ response: { status: 403 } });
  await act(async () => {
    await view.result.current.refetch();
  });
  await waitFor(() => expect(view.result.current.error).toBeInstanceOf(MobileAccessDeniedError));
  expect(client.getQueryData(sibling)).toBeUndefined();
  expect(client.getQueryData(list)).toBeUndefined();
  expect(client.getQueryData(other)).toEqual([]);
  expect(client.getQueryData(detail)).toEqual([]);
  await view.unmount();
  client.clear();
});

it('workout detail denial survives failed refresh without incrementing canonical read proof', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  client.setQueryData(accountQueryKeys.me('account'), { id: 'account' });
  const data = {
    id: 'workout',
    athleteId: 'account',
    title: 'Private',
    status: 'PLANNED',
    exercises: [],
  };
  get.mockResolvedValueOnce({ response: { status: 200 }, data });
  const view = await renderHook(() => useWorkoutDetailsQuery('workout'), { wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(view.result.current.canonicalReadVersion).toBe(1);
  get.mockResolvedValueOnce({ response: { status: 403 } });
  await act(async () => {
    await view.result.current.refetch();
  });
  await waitFor(() => expect(view.result.current.error).toBeInstanceOf(MobileAccessDeniedError));
  await view.unmount();
  const reopened = await renderHook(() => useWorkoutDetailsQuery('workout'), { wrapper });
  get.mockResolvedValueOnce({ response: { status: 500 } });
  await act(async () => {
    await reopened.result.current.refetch();
  });
  expect(reopened.result.current.error).toBeInstanceOf(MobileAccessDeniedError);
  expect(reopened.result.current.canonicalReadVersion).toBe(1);
  get.mockResolvedValueOnce({ response: { status: 200 }, data });
  await act(async () => {
    await reopened.result.current.refetch();
  });
  await waitFor(() => expect(reopened.result.current.isSuccess).toBe(true));
  expect(reopened.result.current.canonicalReadVersion).toBe(2);
  await reopened.unmount();
  client.clear();
});

it('ignores a stale calendar 401 after same-account session replacement', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const marker = accountQueryKeys.me('account');
  const sibling = [...accountQueryKeys.workouts('account'), 'ALL'];
  client.setQueryData(marker, { id: 'account' });
  get.mockImplementationOnce(async () => {
    client.removeQueries({ queryKey: marker, exact: true });
    client.setQueryData(marker, { id: 'account' });
    client.setQueryData(sibling, []);
    return { response: { status: 401 } };
  });
  const view = await renderHook(() => useWorkoutCalendarQuery({ year: 2026, month: 11 }), {
    wrapper,
  });
  await waitFor(() => expect(view.result.current.error).toMatchObject({ reason: 'scopeChanged' }));
  expect(signOut).not.toHaveBeenCalled();
  expect(client.getQueryData(sibling)).toEqual([]);
  expect(get).toHaveBeenCalledOnce();
  await view.unmount();
  client.clear();
});

it('catalog denial revokes cached search selections and retains typed denial until fresh read', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnMount: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const marker = accountQueryKeys.me('account');
  client.setQueryData(marker, { id: 'account' });
  const privateExercise = { id: 'exercise', name: 'Private exercise', isArchived: false };
  const data = { data: [privateExercise], meta: { totalPages: 2, total: 21 } };
  get.mockResolvedValueOnce({ response: { status: 200 }, data });
  const first = await renderHook(() => useExercisesQuery({ search: 'first' }), { wrapper });
  await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
  const remembered = first.result.current.captureSelection(
    privateExercise.id,
    privateExercise.name,
  );
  expect(remembered()).toBe(true);
  await first.unmount();
  const sibling = ['account', 'account', 'exercises', 'first', 'all-muscles', 'all-equipment'];
  const other = ['account', 'other', 'exercises', 'first', 'all-muscles', 'all-equipment'];
  client.setQueryData(other, { pages: [data], pageParams: [1] });
  get.mockResolvedValueOnce({ response: { status: 200 }, data });
  const second = await renderHook(() => useExercisesQuery({ search: 'second' }), { wrapper });
  await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
  get.mockResolvedValueOnce({ response: { status: 403 } });
  await act(async () => {
    await second.result.current.fetchNextPage();
  });
  await waitFor(() => expect(second.result.current.error).toBeInstanceOf(MobileAccessDeniedError));
  expect(client.getQueryData(sibling)).toBeUndefined();
  expect(client.getQueryData(other)).toBeDefined();
  expect(remembered()).toBe(false);
  get.mockResolvedValueOnce({ response: { status: 500 } });
  await act(async () => {
    await second.result.current.refetch();
  });
  expect(second.result.current.error).toBeInstanceOf(MobileAccessDeniedError);
  get.mockResolvedValueOnce({ response: { status: 200 }, data });
  await act(async () => {
    await second.result.current.refetch();
  });
  await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
  const current = second.result.current.captureSelection(privateExercise.id, privateExercise.name);
  expect(current()).toBe(true);
  client.removeQueries({ queryKey: marker, exact: true });
  client.setQueryData(marker, { id: 'account' });
  expect(current()).toBe(false);
  expect(get).toHaveBeenCalledTimes(5);
  await second.unmount();
  client.clear();
});
