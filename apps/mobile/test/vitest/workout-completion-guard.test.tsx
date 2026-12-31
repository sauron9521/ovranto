import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureWorkoutCompletionGuard,
  useWorkoutDetailsQuery,
  useWorkoutTransition,
  type WorkoutDetails,
} from '@/features/workouts/model/workout-details-query';
import { MobileAccessDeniedError, MobileReadHttpError } from '@/shared/api/api-error-policy';
import { useAuth } from '@/features/auth';
import { accountQueryKeys } from '@/shared/api/query-client';

vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
vi.mock('@/features/auth', () => ({ useAuth: vi.fn() }));
const accountId = 'athlete-a';
const workoutId = 'workout-a';
const markerKey = accountQueryKeys.me(accountId);
const detailKey = accountQueryKeys.workoutDetail(accountId, workoutId);
const readKey = accountQueryKeys.workoutDetailRead(accountId, workoutId);
const post = vi.fn();
const get = vi.fn();
const signOut = vi.fn();
let client: QueryClient;
let snapshot: WorkoutDetails;

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity, retry: false } },
  });
  snapshot = {
    id: workoutId,
    title: 'Legs',
    athleteId: accountId,
    status: 'IN_PROGRESS',
    exercises: [],
  } as unknown as WorkoutDetails;
  client.setQueryData(markerKey, { id: accountId });
  client.setQueryData(detailKey, snapshot, { updatedAt: 100 });
  client.setQueryData(readKey, 5);
  onlineManager.setOnline(true);
  post.mockReset();
  get.mockReset();
  signOut.mockReset().mockResolvedValue(undefined);
  vi.mocked(useAuth).mockReturnValue({
    account: { id: accountId },
    getScopedApi: (current: () => boolean) => (current() ? { POST: post, GET: get } : null),
    signOut,
  } as unknown as ReturnType<typeof useAuth>);
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
});

const guard = () => captureWorkoutCompletionGuard(client, accountId, workoutId, snapshot, 100);

describe('workout completion snapshot proof', () => {
  it('requires the same verified account, exact snapshot, and canonical read version', () => {
    const proof = guard();
    expect(proof()).toBe(true);
    expect(captureWorkoutCompletionGuard(client, 'other', workoutId, snapshot, 100)()).toBe(false);
    expect(captureWorkoutCompletionGuard(client, accountId, 'other', snapshot, 100)()).toBe(false);
    client.setQueryData(readKey, 6);
    expect(proof()).toBe(false);
  });

  it('rejects changed snapshots and failed or in-flight revalidation', async () => {
    const proof = guard();
    const entry = client.getQueryCache().find({ queryKey: detailKey, exact: true })!;
    entry.setState({ fetchStatus: 'fetching' });
    expect(proof()).toBe(false);
    entry.setState({ fetchStatus: 'idle', status: 'error' });
    expect(proof()).toBe(false);
    entry.setState({ status: 'success' });
    client.setQueryData(detailKey, { ...snapshot, status: 'COMPLETED' });
    expect(proof()).toBe(false);
  });

  it('rejects old consent even when the same account signs in with identical data', () => {
    const proof = guard();
    client.clear();
    client.setQueryData(markerKey, { id: accountId });
    client.setQueryData(detailKey, snapshot, { updatedAt: 100 });
    client.setQueryData(readKey, 5);
    expect(proof()).toBe(false);
    expect(guard()()).toBe(true);
  });
});

async function mountTransition() {
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useWorkoutTransition(workoutId), { wrapper });
}

describe('workout transition session fencing', () => {
  it('updates only the current account after an acknowledged completion', async () => {
    const done = { ...snapshot, status: 'COMPLETED' };
    post.mockResolvedValue({ response: { status: 200 }, data: done });
    const view = await mountTransition();
    await act(async () => view.result.current.mutate('complete'));
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(post).toHaveBeenCalledExactlyOnceWith('/v1/workouts/{id}/complete', {
      params: { path: { id: workoutId } },
    });
    expect(client.getQueryData(detailKey)).toEqual(done);
    await view.unmount();
  });

  it('does not send completion after the reviewed snapshot is invalidated before dispatch', async () => {
    const proof = guard();
    const view = await mountTransition();
    client.setQueryData(readKey, 6);
    await act(async () => view.result.current.mutate('complete', { canSend: proof }));
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(post).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('does not restore a stale receipt or sign out a replacement session', async () => {
    const view = await mountTransition();
    let finish!: (result: unknown) => void;
    post.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await act(async () => view.result.current.mutate('complete'));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    client.clear();
    client.setQueryData(markerKey, { id: accountId });
    client.setQueryData(detailKey, snapshot);
    await view.rerender(undefined);
    await act(async () => finish({ response: { status: 401 } }));
    expect(signOut).not.toHaveBeenCalled();
    expect(client.getQueryData(detailKey)).toEqual(snapshot);
    await view.unmount();
  });

  it('rejects a late old-scope successful receipt and never sends offline requests', async () => {
    const view = await mountTransition();
    let finish!: (result: unknown) => void;
    post.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await act(async () => view.result.current.mutate('complete'));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    client.clear();
    client.setQueryData(markerKey, { id: accountId });
    client.setQueryData(detailKey, snapshot);
    await view.rerender(undefined);
    await act(async () =>
      finish({ response: { status: 200 }, data: { ...snapshot, status: 'COMPLETED' } }),
    );
    expect(client.getQueryData(detailKey)).toEqual(snapshot);
    await view.unmount();

    const next = await mountTransition();
    onlineManager.setOnline(false);
    await act(async () => next.result.current.mutate('complete'));
    await waitFor(() => expect(next.result.current.isError).toBe(true));
    expect(post).toHaveBeenCalledOnce();
    onlineManager.setOnline(true);
    expect(post).toHaveBeenCalledOnce();
    await next.unmount();
  });
});
describe('start and completion recovery', () => {
  it.each([
    [400, 'conflict', true],
    [401, 'session', false],
    [403, 'forbidden', false],
    [404, 'conflict', true],
    [409, 'conflict', true],
    [422, 'validation', false],
    [503, 'server', true],
  ] as const)('handles start HTTP %i without replay', async (status, code, needsRead) => {
    const planned = { ...snapshot, status: 'PLANNED' };
    client.setQueryData(detailKey, planned);
    const view = await mountTransition();
    post.mockResolvedValueOnce({ response: { status }, error: { message: 'private' } });
    await act(async () => view.result.current.mutate('start'));
    await waitFor(() => expect(view.result.current.failure?.code).toBe(code));
    expect(view.result.current.needsRead).toBe(needsRead);
    expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    expect(post).toHaveBeenCalledExactlyOnceWith('/v1/workouts/{id}/start', {
      params: { path: { id: workoutId } },
    });
    expect(client.getQueryData(detailKey)).toEqual(planned);
    await view.unmount();
  });
  it('accepts a verified start without advancing the read version', async () => {
    client.setQueryData(detailKey, { ...snapshot, status: 'PLANNED' });
    const view = await mountTransition();
    post.mockResolvedValueOnce({
      response: { status: 200 },
      data: {
        ...snapshot,
        exercises: [
          {
            id: 'bench',
            sets: [{ id: 'set-1', workoutExerciseId: 'bench', revision: 0, status: 'PENDING' }],
          },
        ],
      },
    });
    await act(async () => view.result.current.mutate('start'));
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(client.getQueryData<WorkoutDetails>(detailKey)?.status).toBe('IN_PROGRESS');
    expect(client.getQueryData(readKey)).toBe(5);
    await view.unmount();
  });
  it('does not accept a start receipt with an incomplete set identity', async () => {
    const planned = { ...snapshot, status: 'PLANNED' };
    client.setQueryData(detailKey, planned);
    const view = await mountTransition();
    post.mockResolvedValueOnce({
      response: { status: 200 },
      data: {
        ...snapshot,
        exercises: [{ id: 'bench', sets: [{ id: 'set-1', status: 'PENDING' }] }],
      },
    });
    await act(async () => view.result.current.mutate('start'));
    await waitFor(() => expect(view.result.current.failure?.code).toBe('unconfirmed'));
    expect(view.result.current.needsRead).toBe(true);
    expect(client.getQueryData(detailKey)).toEqual(planned);
    expect(client.getQueryData(readKey)).toBe(5);
    expect(post).toHaveBeenCalledOnce();
    await view.unmount();
  });

  it('rejects start from a non-planned snapshot without sending', async () => {
    const view = await mountTransition();
    await act(async () => view.result.current.mutate('start'));
    await waitFor(() => expect(view.result.current.failure?.code).toBe('conflict'));
    expect(post).not.toHaveBeenCalled();
    await view.unmount();
  });
  it('does not let a late start overwrite a newer completed workout', async () => {
    client.setQueryData(detailKey, { ...snapshot, status: 'PLANNED' });
    const done = { ...snapshot, status: 'COMPLETED' };
    const view = await mountTransition();
    post.mockImplementationOnce(async () => {
      client.setQueryData(detailKey, done);
      client.setQueryData(readKey, 6);
      return { response: { status: 200 }, data: snapshot };
    });
    await act(async () => view.result.current.mutate('start'));
    await waitFor(() => expect(view.result.current.needsRead).toBe(true));
    expect(view.result.current.failure?.readVersion).toBe(6);
    expect(client.getQueryData(detailKey)).toEqual(done);
    await view.unmount();
  });
  it('respects Retry-After and never resends on expiry', async () => {
    const view = await mountTransition();
    post.mockResolvedValueOnce({
      response: { status: 429, headers: new Headers({ 'Retry-After': '1' }) },
    });
    await act(async () => view.result.current.mutate('complete'));
    await waitFor(() => expect(view.result.current.limited).toBe(true));
    expect(view.result.current.failure?.seconds).toBe(1);
    expect(view.result.current.needsRead).toBe(false);
    await waitFor(() => expect(view.result.current.limited).toBe(false), { timeout: 3000 });
    expect(post).toHaveBeenCalledOnce();
    await view.unmount();
  });
  it('unlocks a lost completion only after a newer verified GET', async () => {
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const view = await renderHook(
      () => {
        const details = useWorkoutDetailsQuery(workoutId);
        const action = useWorkoutTransition(workoutId, details.canonicalReadVersion);
        return { details, action };
      },
      { wrapper },
    );
    post.mockRejectedValueOnce(new Error('lost'));
    get.mockResolvedValueOnce({ response: { status: 403 } }).mockResolvedValueOnce({
      response: { status: 200 },
      data: { ...snapshot, status: 'COMPLETED' },
    });
    await act(async () => view.result.current.action.mutate('complete'));
    await waitFor(() => expect(view.result.current.action.needsRead).toBe(true));
    await act(async () => {
      client.setQueryData(detailKey, { ...snapshot, title: 'Cache only' });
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
    expect(view.result.current.details.data?.status).toBe('COMPLETED');
    expect(view.result.current.action.failure).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledOnce();
    await view.unmount();
  });

  it.each([
    { id: 'different-workout' },
    { athleteId: 'another-account' },
    { status: 'IN_PROGRESS' },
    { exercises: [{ id: 'bench', sets: null }] },
    { exercises: [{ id: 'bench', sets: [null] }] },
  ])('keeps an unrelated or invalid completion out of the cache %#', async (change) => {
    const view = await mountTransition();
    try {
      post.mockResolvedValueOnce({
        response: { status: 200 },
        data: { ...snapshot, status: 'COMPLETED', ...change },
      });
      await act(async () => view.result.current.mutate('complete', { canSend: guard() }));
      await waitFor(() => expect(view.result.current.needsRead).toBe(true));
      expect(post).toHaveBeenCalledOnce();
      expect(client.getQueryData(detailKey)).toEqual(snapshot);
      expect(view.result.current.isError).toBe(true);
    } finally {
      await view.unmount();
    }
  });

  it('does not surface a raw transport error or replay a lost completion', async () => {
    const view = await mountTransition();
    try {
      post.mockRejectedValueOnce(new Error('raw transport message'));
      await act(async () => view.result.current.mutate('complete', { canSend: guard() }));
      await waitFor(() => expect(view.result.current.isError).toBe(true));
      expect(view.result.current.error?.message).not.toContain('raw transport message');
      expect(post).toHaveBeenCalledOnce();
    } finally {
      await view.unmount();
    }
  });
});

it.each([
  {
    action: 'start',
    error: new MobileAccessDeniedError(),
    before: 'PLANNED',
    after: 'IN_PROGRESS',
  },
  {
    action: 'complete',
    error: new MobileReadHttpError(404, 'hidden'),
    before: 'IN_PROGRESS',
    after: 'COMPLETED',
  },
] as const)(
  'keeps detail denial after late $action receipt',
  async ({ action, error, before, after }) => {
    const original = { ...snapshot, status: before };
    client.setQueryData(detailKey, original);
    post.mockImplementationOnce(async () => {
      await expect(
        client.fetchQuery({
          queryKey: detailKey,
          queryFn: async () => {
            throw error;
          },
          staleTime: 0,
          retry: false,
        }),
      ).rejects.toBe(error);
      return { response: { status: 200 }, data: { ...original, status: after } };
    });
    const view = await mountTransition();
    await act(async () => view.result.current.mutate(action));
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(view.result.current.needsRead).toBe(true);
    expect(client.getQueryState(detailKey)?.error).toBe(error);
    expect(client.getQueryData(detailKey)).toEqual(original);
    expect(client.getQueryData(readKey)).toBe(5);
    expect(post).toHaveBeenCalledOnce();
    await view.unmount();
  },
);
