import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCancelWorkout, useUpdateWorkoutTitle } from '@/features/workouts/model/workout-edit';
import { useWorkoutDetailsQuery } from '@/features/workouts/model/workout-details-query';
import { MobileAccessDeniedError, MobileReadHttpError } from '@/shared/api/api-error-policy';
import { useAuth } from '@/features/auth';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';

vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
vi.mock('@/features/auth', () => ({ useAuth: vi.fn() }));
const client = createMobileQueryClient();
const owner = 'athlete-a';
const id = 'workout-a';
const marker = accountQueryKeys.me(owner);
const detail = accountQueryKeys.workoutDetail(owner, id);
const read = accountQueryKeys.workoutDetailRead(owner, id);
const planned = { id, athleteId: owner, status: 'PLANNED', title: 'Legs', exercises: [] };
const cancelled = { ...planned, status: 'CANCELLED' };
const post = vi.fn();
const patch = vi.fn();
const signOut = vi.fn();
const get = vi.fn();
const api = { GET: get, POST: post, PATCH: patch };
const reply = (status: number, data?: unknown, header?: string) => ({
  response: { status, headers: new Headers(header ? { 'Retry-After': header } : {}) },
  data,
  error: { message: 'private server detail' },
});
const callbacks = () => ({ canSend: () => true, onSettled: vi.fn() });
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  client.setQueryData(marker, { id: owner });
  client.setQueryData(detail, planned);
  client.setQueryData(read, 5);
  vi.mocked(useAuth).mockReturnValue({
    account: { id: owner },
    capabilities: { athlete: true, trainer: false, admin: false },
    getScopedApi: (current: () => boolean) => (current() ? api : null),
    signOut,
  } as unknown as ReturnType<typeof useAuth>);
});
afterEach(() => {
  client.clear();
  vi.clearAllMocks();
  onlineManager.setOnline(true);
});

it.each([200, 401])(
  'ignores late cancellation HTTP %i after the same athlete signs in again',
  async (status) => {
    post.mockImplementationOnce(async () => {
      client.clear();
      client.setQueryData(marker, { id: owner });
      client.setQueryData(detail, planned);
      return reply(status, cancelled);
    });
    const view = await renderHook(() => useCancelWorkout(id), { wrapper });
    const options = callbacks();
    await act(async () => view.result.current.mutate(undefined, options));
    await waitFor(() => expect(options.onSettled).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledOnce();
    expect(signOut).not.toHaveBeenCalled();
    expect(client.getQueryData(detail)).toEqual(planned);
    await view.unmount();
  },
);
it('records a matching trimmed title and never advances the GET proof', async () => {
  const renamed = { ...planned, title: 'Back' };
  patch.mockResolvedValueOnce(reply(200, renamed));
  const view = await renderHook(() => useUpdateWorkoutTitle(id, 5), { wrapper });
  const options = callbacks();
  await act(async () => view.result.current.mutate('  Back  ', options));
  await waitFor(() => expect(options.onSettled).toHaveBeenCalledOnce());
  expect(patch).toHaveBeenCalledExactlyOnceWith('/v1/workouts/{id}', {
    params: { path: { id } },
    body: { title: 'Back' },
  });
  expect(client.getQueryData(detail)).toEqual(renamed);
  expect(client.getQueryData(read)).toBe(5);
  await view.unmount();
});

it('applies a confirmed cancellation to the right workout only', async () => {
  post.mockResolvedValueOnce(reply(200, cancelled));
  const view = await renderHook(() => useCancelWorkout(id, 5), { wrapper });
  const options = callbacks();
  await act(async () => view.result.current.mutate(undefined, options));
  await waitFor(() => expect(options.onSettled).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledExactlyOnceWith('/v1/workouts/{id}/cancel', {
    params: { path: { id } },
  });
  expect(client.getQueryData(detail)).toEqual(cancelled);
  await view.unmount();
});

it.each([
  [400, 'conflict', true],
  [401, 'session', false],
  [403, 'forbidden', false],
  [404, 'conflict', true],
  [409, 'conflict', true],
  [422, 'validation', false],
  [503, 'server', true],
] as const)(
  'classifies HTTP %i, without replay or server details',
  async (status, code, needsRead) => {
    post.mockResolvedValueOnce(reply(status));
    const view = await renderHook(() => useCancelWorkout(id, 5), { wrapper });
    await act(async () => view.result.current.mutate(undefined, callbacks()));
    await waitFor(() => expect(view.result.current.failure?.code).toBe(code));
    expect(view.result.current.needsRead).toBe(needsRead);
    expect(view.result.current.failure?.message).toBe(code);
    expect(post).toHaveBeenCalledOnce();
    expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    expect(client.getQueryData(detail)).toEqual(planned);
    await view.unmount();
  },
);

it.each([undefined, planned, { ...cancelled, id: 'other' }, { ...cancelled, athleteId: 'other' }])(
  'rejects an incomplete or mismatched cancellation receipt %#',
  async (data) => {
    post.mockResolvedValueOnce(reply(200, data));
    const view = await renderHook(() => useCancelWorkout(id, 5), { wrapper });
    await act(async () => view.result.current.mutate(undefined, callbacks()));
    await waitFor(() => expect(view.result.current.needsRead).toBe(true));
    expect(client.getQueryData(detail)).toEqual(planned);
    expect(client.getQueryState(detail)?.isInvalidated).toBe(true);
    await view.unmount();
  },
);

it('holds a lost PATCH for a newer server read without replaying it', async () => {
  patch.mockImplementationOnce(async () => {
    client.setQueryData(read, 6);
    throw new Error('private transport detail');
  });
  const view = await renderHook((version: number) => useUpdateWorkoutTitle(id, version), {
    wrapper,
    initialProps: 5,
  });
  await act(async () => view.result.current.mutate('Back', callbacks()));
  await waitFor(() => expect(view.result.current.failure?.code).toBe('unconfirmed'));
  await view.rerender(6);
  expect(view.result.current.needsRead).toBe(true);
  await view.rerender(7);
  expect(view.result.current.failure).toBeNull();
  expect(view.result.current.needsRead).toBe(false);
  expect(patch).toHaveBeenCalledOnce();
  await view.unmount();
});

it('rejects an offline press even when connectivity returns before dispatch', async () => {
  const view = await renderHook(() => useCancelWorkout(id, 5), { wrapper });
  await act(async () => {
    onlineManager.setOnline(false);
    view.result.current.mutate(undefined, callbacks());
    onlineManager.setOnline(true);
  });
  await waitFor(() => expect(view.result.current.failure?.code).toBe('offline'));
  expect(post).not.toHaveBeenCalled();
  await view.unmount();
});

it('checks consent again at dispatch', async () => {
  const view = await renderHook(() => useCancelWorkout(id, 5), { wrapper });
  await act(async () =>
    view.result.current.mutate(undefined, { ...callbacks(), canSend: () => false }),
  );
  await waitFor(() => expect(view.result.current.failure?.code).toBe('conflict'));
  expect(post).not.toHaveBeenCalled();
  await view.unmount();
});

it.each([
  ['bad', 60],
  ['95000', 86400],
  ['90', 90],
] as const)('honors Retry-After %s', async (header, seconds) => {
  post.mockResolvedValueOnce(reply(429, undefined, header));
  const view = await renderHook(() => useCancelWorkout(id, 5), { wrapper });
  await act(async () => view.result.current.mutate(undefined, callbacks()));
  await waitFor(() => expect(view.result.current.limited).toBe(true));
  expect(view.result.current.failure?.seconds).toBe(seconds);
  const second = callbacks();
  await act(async () => view.result.current.mutate(undefined, second));
  await waitFor(() => expect(second.onSettled).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledOnce();
  await view.unmount();
});

it('unlocks on expiry without sending another rename', async () => {
  patch.mockResolvedValueOnce(reply(429, undefined, '1'));
  const view = await renderHook(() => useUpdateWorkoutTitle(id, 5), { wrapper });
  await act(async () => view.result.current.mutate('Back', callbacks()));
  await waitFor(() => expect(view.result.current.limited).toBe(true));
  await waitFor(() => expect(view.result.current.limited).toBe(false), { timeout: 3000 });
  expect(patch).toHaveBeenCalledOnce();
  await view.unmount();
});

it('unlocks a real detail query only after a verified GET, never a cache write or failed read', async () => {
  post.mockRejectedValueOnce(new Error('lost'));
  get.mockResolvedValueOnce(reply(403)).mockResolvedValueOnce(reply(200, cancelled));
  const view = await renderHook(
    () => {
      const details = useWorkoutDetailsQuery(id);
      const action = useCancelWorkout(id, details.canonicalReadVersion);
      return { action, details };
    },
    { wrapper },
  );
  const { details, action } = view.result.current;
  await act(async () =>
    action.mutate(undefined, { ...callbacks(), canSend: details.captureEditGuard() }),
  );
  await waitFor(() => expect(view.result.current.action.needsRead).toBe(true));
  await act(async () => {
    client.setQueryData(detail, { ...planned, title: 'Changed' });
  });
  expect(view.result.current.action.needsRead).toBe(true);
  await act(async () => {
    await view.result.current.details.refetch();
  });
  await waitFor(() => expect(view.result.current.details.isError).toBe(true));
  expect(view.result.current.action.needsRead).toBe(true);
  await act(async () => {
    await view.result.current.details.refetch();
  });
  await waitFor(() => expect(view.result.current.action.needsRead).toBe(false));
  expect(view.result.current.details.data?.status).toBe('CANCELLED');
  expect(get).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledOnce();
  await view.unmount();
});

it.each([
  { action: 'rename', error: new MobileAccessDeniedError() },
  { action: 'cancel', error: new MobileReadHttpError(404, 'hidden') },
] as const)(
  'does not publish an acknowledged $action after detail revocation',
  async ({ action, error }) => {
    const response = action === 'rename' ? { ...planned, title: 'Back' } : cancelled;
    const send = action === 'rename' ? patch : post;
    send.mockImplementationOnce(async () => {
      await expect(
        client.fetchQuery({
          queryKey: detail,
          queryFn: async () => {
            throw error;
          },
          staleTime: 0,
          retry: false,
        }),
      ).rejects.toBe(error);
      return reply(200, response);
    });
    const view = await renderHook(
      () => ({
        rename: useUpdateWorkoutTitle(id, 5),
        cancel: useCancelWorkout(id, 5),
      }),
      { wrapper },
    );
    const options = callbacks();
    await act(async () => {
      if (action === 'rename') view.result.current.rename.mutate('Back', options);
      else view.result.current.cancel.mutate(undefined, options);
    });
    await waitFor(() => expect(options.onSettled).toHaveBeenCalledOnce());
    await waitFor(() => expect(view.result.current[action].needsRead).toBe(true));
    expect(client.getQueryState(detail)?.error).toBe(error);
    expect(client.getQueryData(detail)).toEqual(planned);
    expect(client.getQueryData(read)).toBe(5);
    expect(send).toHaveBeenCalledOnce();
    expect(signOut).not.toHaveBeenCalled();
    await view.unmount();
  },
);

it('does not dispatch an edit from a denied cached detail even with stale consent', async () => {
  const denied = new MobileAccessDeniedError();
  await expect(
    client.fetchQuery({
      queryKey: detail,
      queryFn: async () => {
        throw denied;
      },
      staleTime: 0,
      retry: false,
    }),
  ).rejects.toBe(denied);
  const view = await renderHook(() => useUpdateWorkoutTitle(id, 5), { wrapper });
  const options = callbacks();
  await act(async () => view.result.current.mutate('Back', options));
  await waitFor(() => expect(options.onSettled).toHaveBeenCalledOnce());
  expect(patch).not.toHaveBeenCalled();
  expect(client.getQueryState(detail)?.error).toBe(denied);
  await waitFor(() => expect(view.result.current.needsRead).toBe(true));
  await view.unmount();
});

it('requires a new authorized GET after a confirmed rename races with a denied GET', async () => {
  const renamed = { ...planned, title: 'Back' };
  let finish!: (result: unknown) => void;
  patch.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  get.mockResolvedValueOnce(reply(403)).mockResolvedValueOnce(reply(200, renamed));
  const view = await renderHook(
    () => {
      const details = useWorkoutDetailsQuery(id);
      const action = useUpdateWorkoutTitle(id, details.canonicalReadVersion);
      return { details, action };
    },
    { wrapper },
  );
  const options = { ...callbacks(), canSend: view.result.current.details.captureEditGuard() };
  await act(async () => view.result.current.action.mutate('Back', options));
  await waitFor(() => expect(patch).toHaveBeenCalledOnce());
  await act(async () => {
    await view.result.current.details.refetch();
  });
  await waitFor(() =>
    expect(view.result.current.details.error).toBeInstanceOf(MobileAccessDeniedError),
  );
  await act(async () => finish(reply(200, renamed)));
  await waitFor(() => expect(view.result.current.action.needsRead).toBe(true));
  expect(view.result.current.details.error).toBeInstanceOf(MobileAccessDeniedError);
  expect(client.getQueryData(detail)).toEqual(planned);
  expect(client.getQueryData(read)).toBe(5);
  await act(async () => {
    await view.result.current.details.refetch();
  });
  await waitFor(() => expect(view.result.current.action.needsRead).toBe(false));
  expect(view.result.current.details.data).toEqual(renamed);
  expect(client.getQueryData(read)).toBe(6);
  expect(get).toHaveBeenCalledTimes(2);
  expect(patch).toHaveBeenCalledOnce();
  await view.unmount();
});
