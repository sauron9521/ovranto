import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  useReceivedTemplate,
  useReceivedTemplates,
} from '@/features/workouts/model/received-template-query';
import { useOwnLibrary, useOwnTemplate } from '@/features/workouts/model/own-template-query';
import { accountQueryKeys } from '@/shared/api/query-client';
import { MobileAccessDeniedError, MobileReadHttpError } from '@/shared/api/api-error-policy';
import type { LibraryQuery } from '@/features/workouts/lib/own-template';

const { get, post, signOut } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  signOut: vi.fn(),
}));
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const owner = uuid(1),
  id = uuid(2),
  rev = 'a'.repeat(64);
const account = { id: owner };
const capabilities = { athlete: true, trainer: false, admin: false };
const getScopedApi = () => ({ GET: get, POST: post });
vi.mock('@/features/auth', () => ({
  useAuth: () => ({ account, capabilities, getScopedApi, signOut }),
}));
vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => uuid(20) }));
const stamp = '2026-12-07T09:00:00.000Z';
const exercise = {
  id: uuid(3),
  exerciseId: uuid(4),
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: null,
  sets: [
    {
      id: uuid(5),
      setNumber: 1,
      setType: 'WORKING',
      plannedReps: 8,
      plannedWeightKg: '62.5',
      plannedDurationSeconds: null,
      plannedDistanceMeters: null,
      restSeconds: 0,
      targetRpe: null,
      targetRir: 0,
      notes: null,
    },
  ],
};
const received = {
  shareId: id,
  revision: rev,
  title: 'Strength',
  notes: null,
  exercises: [exercise],
};
const own = {
  revision: rev,
  template: {
    id,
    folderId: null,
    title: 'Strength',
    notes: null,
    sortOrder: 0,
    createdAt: stamp,
    updatedAt: stamp,
    archivedAt: null,
    exercises: [exercise],
  },
};
const filters: LibraryQuery = {
  folderId: null,
  folderStatus: 'active',
  folderPage: 1,
  status: 'active',
  page: 1,
};
const response = (status: number, data?: unknown) => ({ response: { status }, data });
const page = (take: number) => ({ data: [], meta: { total: 0, skip: 0, take, totalPages: 0 } });
const clients: QueryClient[] = [];
function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  client.setQueryData(accountQueryKeys.me(owner), account);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => clients.splice(0).forEach((client) => client.clear()));

it.each(['own', 'received'] as const)(
  'rejects a stale %s apply after the live cache is denied or replaced',
  async (source) => {
    const { client, wrapper } = harness();
    const key = ['account', owner, source + '-template', id];
    get.mockResolvedValue(response(200, source === 'own' ? own : received));
    const useRead = source === 'own' ? useOwnTemplate : useReceivedTemplate;
    const view = await renderHook(() => useRead(id), { wrapper });
    await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
    const apply = view.result.current.mutation.mutateAsync;
    await act(async () => {
      client
        .getQueryCache()
        .find({ queryKey: key, exact: true })!
        .setState({ status: 'error', error: new MobileAccessDeniedError() });
      expect(await apply(rev)).toEqual({ kind: 'conflict' });
      client.setQueryData(key, {
        ...(source === 'own' ? own : received),
        revision: 'b'.repeat(64),
      });
      expect(await apply(rev)).toEqual({ kind: 'conflict' });
    });
    expect(post).not.toHaveBeenCalled();
    await view.unmount();
  },
);

it('does not clone after the live own-template query has been denied', async () => {
  const { client, wrapper } = harness();
  get.mockResolvedValue(response(200, own));
  const view = await renderHook(() => useOwnTemplate(id), { wrapper });
  await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
  const clone = view.result.current.cloneMutation.mutateAsync;
  await act(async () => {
    client
      .getQueryCache()
      .find({ queryKey: ['account', owner, 'own-template', id], exact: true })!
      .setState({ status: 'error', error: new MobileAccessDeniedError() });
    expect(await clone({ revision: rev, title: 'Copy' })).toEqual({ kind: 'conflict' });
  });
  expect(post).not.toHaveBeenCalled();
  await view.unmount();
});

it('blocks folder writes when the reviewed library is replaced or denied', async () => {
  const { client, wrapper } = harness();
  get.mockImplementation(async (path: string) =>
    response(200, page(path === '/v1/template-folders' ? 100 : 20)),
  );
  const view = await renderHook(() => useOwnLibrary(filters), { wrapper });
  await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
  const write = view.result.current.mutation.mutateAsync;
  await act(async () => {
    client
      .getQueryCache()
      .find({ queryKey: ['account', owner, 'own-templates', filters], exact: true })!
      .setState({ status: 'error', error: new MobileAccessDeniedError() });
    expect(await write({ kind: 'create', name: 'New folder' })).toEqual({ kind: 'conflict' });
  });
  expect(post).not.toHaveBeenCalled();
  await view.unmount();
});

it('keeps a received list denial through a failed refresh and clears it on success', async () => {
  const { client, wrapper } = harness();
  const key = ['account', owner, 'received-templates', 1];
  get.mockResolvedValue(response(200, page(20)));
  const view = await renderHook(() => useReceivedTemplates(1), { wrapper });
  await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
  get.mockResolvedValue(response(403));
  await act(async () => {
    await view.result.current.query.refetch();
  });
  await waitFor(() =>
    expect(view.result.current.query.error).toBeInstanceOf(MobileAccessDeniedError),
  );
  get.mockResolvedValue(response(500));
  await act(async () => {
    await view.result.current.query.refetch();
  });
  expect(client.getQueryState(key)?.error).toBeInstanceOf(MobileAccessDeniedError);
  get.mockResolvedValue(response(200, page(20)));
  await act(async () => {
    await view.result.current.query.refetch();
  });
  await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
  expect(signOut).not.toHaveBeenCalled();
  await view.unmount();
});

it('keeps a received detail not-found through a failed refresh', async () => {
  const { client, wrapper } = harness();
  const key = ['account', owner, 'received-template', id];
  get.mockResolvedValue(response(200, received));
  const view = await renderHook(() => useReceivedTemplate(id), { wrapper });
  await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
  get.mockResolvedValue(response(404));
  await act(async () => {
    await view.result.current.query.refetch();
  });
  await waitFor(() => expect(view.result.current.query.error).toMatchObject({ status: 404 }));
  get.mockResolvedValue(response(500));
  await act(async () => {
    await view.result.current.query.refetch();
  });
  expect(client.getQueryState(key)?.error).toBeInstanceOf(MobileReadHttpError);
  expect(client.getQueryState(key)?.error).toMatchObject({ status: 404 });
  await view.unmount();
});

it.each(['own', 'received'] as const)(
  'permits a reviewed %s revision only after the live read is idle',
  async (source) => {
    const { client, wrapper } = harness();
    const key = ['account', owner, source + '-template', id];
    get.mockResolvedValue(response(200, source === 'own' ? own : received));
    const useRead = source === 'own' ? useOwnTemplate : useReceivedTemplate;
    const view = await renderHook(() => useRead(id), { wrapper });
    await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
    const apply = view.result.current.mutation.mutateAsync;
    const cached = client.getQueryCache().find({ queryKey: key, exact: true })!;
    await act(async () => {
      cached.setState({ fetchStatus: 'fetching' });
      expect(await apply(rev)).toEqual({ kind: 'conflict' });
      cached.setState({ fetchStatus: 'paused' });
      expect(await apply(rev)).toEqual({ kind: 'conflict' });
      cached.setState({ fetchStatus: 'idle' });
      expect(post).not.toHaveBeenCalled();
      post.mockResolvedValue(
        response(201, {
          id: uuid(8),
          athleteId: owner,
          createdById: owner,
          programAssignmentId: null,
          programWorkoutId: null,
          status: 'PLANNED',
        }),
      );
      expect(await apply(rev)).toEqual({ kind: 'saved', id: uuid(8) });
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe(
      source === 'own' ? '/v1/workouts/from-template' : '/v1/workouts/from-shared-template',
    );
    await view.unmount();
  },
);

it('permits a current own-template clone and folder creation', async () => {
  const { wrapper } = harness();
  get.mockImplementation(async (path: string) =>
    response(
      200,
      path === '/v1/workout-templates/{id}'
        ? own
        : page(path === '/v1/template-folders' ? 100 : 20),
    ),
  );
  const detail = await renderHook(() => useOwnTemplate(id), { wrapper });
  const library = await renderHook(() => useOwnLibrary(filters), { wrapper });
  await waitFor(() =>
    expect(detail.result.current.query.isSuccess && library.result.current.query.isSuccess).toBe(
      true,
    ),
  );
  post.mockResolvedValueOnce(
    response(201, { ...own, template: { ...own.template, id: uuid(9), title: 'Copy' } }),
  );
  await act(async () => {
    expect(
      await detail.result.current.cloneMutation.mutateAsync({ revision: rev, title: 'Copy' }),
    ).toEqual({ kind: 'saved', id: uuid(9) });
  });
  await waitFor(() =>
    expect(library.result.current.query.isSuccess && !library.result.current.query.isFetching).toBe(
      true,
    ),
  );
  post.mockResolvedValueOnce(
    response(201, {
      id: uuid(10),
      name: 'New folder',
      sortOrder: 0,
      createdAt: stamp,
      updatedAt: stamp,
      archivedAt: null,
    }),
  );
  await act(async () => {
    expect(
      await library.result.current.mutation.mutateAsync({ kind: 'create', name: 'New folder' }),
    ).toEqual({ kind: 'saved' });
  });
  expect(post).toHaveBeenCalledTimes(2);
  await detail.unmount();
  await library.unmount();
});
