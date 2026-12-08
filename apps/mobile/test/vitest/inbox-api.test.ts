import { QueryClient, focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';
import type { createMobileApi } from '@/shared/api/client';
import {
  captureInboxScope,
  readInbox,
  readUnread,
  resolveProgramTarget,
  writeRead,
} from '@/features/notifications/services/inbox-api';
import { createNotificationOpenCoordinator } from '@/features/notifications/lib/notification-open';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const notificationId = '33333333-3333-4333-8333-333333333333';
const assignmentId = '44444444-4444-4444-8444-444444444444';
const grants = { athlete: true, trainer: false, admin: false };
const item = {
  id: notificationId,
  type: 'program.assigned',
  templateKey: 'program.assigned',
  category: 'PROGRAM',
  target: { kind: 'PROGRAM_ASSIGNMENT', id: assignmentId },
};
const ok = (data: unknown) => ({ response: { status: 200, ok: true }, data });
const fail = (status: number) => ({ response: { status, ok: false } });
const clients: QueryClient[] = [];

function harness() {
  const client = createMobileQueryClient();
  clients.push(client);
  client.setQueryData(accountQueryKeys.me(owner), { id: owner });
  const get = vi.fn(),
    post = vi.fn(),
    patch = vi.fn(),
    signOut = vi.fn(async () => undefined);
  const getScopedApi = vi.fn((current: () => boolean) =>
    current()
      ? ({ GET: get, POST: post, PATCH: patch } as unknown as ReturnType<typeof createMobileApi>)
      : null,
  );
  const scope = captureInboxScope(client, owner, grants, { getScopedApi, signOut });
  const signal = new AbortController().signal;
  const navigate = vi.fn();
  const coordinator = createNotificationOpenCoordinator({
    getVerifiedScope: () =>
      scope.epoch && scope.isCurrent()
        ? { ownerId: owner, epoch: scope.epoch, capabilities: grants }
        : null,
    resolveAuthorizedTarget: (id, _, sig) => resolveProgramTarget(scope, id, sig),
    navigate,
  });
  return { client, get, post, patch, signOut, getScopedApi, scope, signal, navigate, coordinator };
}

beforeEach(() => {
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
});
afterEach(() => {
  clients.splice(0).forEach((client) => client.clear());
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

describe('Mobile Inbox authenticated API', () => {
  it('uses the verified owner fence on every inbox operation and cursor', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(ok({ count: 3 }))
      .mockResolvedValueOnce(ok({ data: [item], nextCursor: 'next' }));
    h.patch.mockResolvedValueOnce(ok(item));
    h.post.mockResolvedValueOnce({ response: { status: 204, ok: true } });
    expect(await readUnread(h.scope, h.signal)).toBe(3);
    expect(
      await readInbox(h.scope, { category: 'PROGRAM', unread: 'true' }, 'cursor', h.signal),
    ).toEqual({ data: [item], nextCursor: 'next' });
    await writeRead(h.scope, notificationId);
    await writeRead(h.scope);
    const headers = { 'x-inbox-owner': owner };
    expect(h.get).toHaveBeenNthCalledWith(1, '/v1/notifications/unread-count', {
      headers,
      signal: h.signal,
    });
    expect(h.get).toHaveBeenNthCalledWith(2, '/v1/notifications', {
      headers,
      signal: h.signal,
      params: { query: { category: 'PROGRAM', unread: 'true', limit: '20', cursor: 'cursor' } },
    });
    expect(h.patch).toHaveBeenCalledExactlyOnceWith('/v1/notifications/{id}/read', {
      headers,
      params: { path: { id: notificationId } },
    });
    expect(h.post).toHaveBeenCalledExactlyOnceWith('/v1/notifications/read-all', { headers });
    expect(h.client.getQueryDefaults(accountQueryKeys.me(owner)).gcTime).toBe(Infinity);
  });
  it.each([
    { data: {}, nextCursor: null },
    { data: Array.from({ length: 21 }, () => item), nextCursor: null },
    { data: [item] },
    { data: [item], nextCursor: 123 },
    { data: [item], nextCursor: ' ' },
    { data: [item], nextCursor: 'current' },
    { data: [], nextCursor: 'next' },
  ])('rejects invalid pagination metadata: %j', async (page) => {
    const h = harness();
    h.get.mockResolvedValueOnce(ok(page));
    await expect(readInbox(h.scope, {}, 'current', h.signal)).rejects.toThrow('Invalid inbox page');
  });

  it('uses the same owner and item when the v1 read-state write is unavailable', async () => {
    const h = harness();
    h.patch
      .mockResolvedValueOnce({
        ...fail(404),
        error: { message: `Cannot PATCH /v1/notifications/${notificationId}/read` },
      })
      .mockResolvedValueOnce(ok(item));
    h.post
      .mockResolvedValueOnce({
        ...fail(404),
        error: { message: 'Cannot POST /v1/notifications/read-all' },
      })
      .mockResolvedValueOnce({ response: { status: 204, ok: true } });

    await writeRead(h.scope, notificationId);
    await writeRead(h.scope);
    const headers = { 'x-inbox-owner': owner };
    const options = { params: { path: { id: notificationId } }, headers };
    expect(h.patch.mock.calls).toEqual([
      ['/v1/notifications/{id}/read', options],
      ['/notifications/{id}/read', options],
    ]);
    expect(h.post.mock.calls).toEqual([
      ['/v1/notifications/read-all', { headers }],
      ['/notifications/read-all', { headers }],
    ]);
  });

  it('skips a legacy write if the verified scope expires before a missing-route response', async () => {
    const h = harness();
    h.patch.mockImplementationOnce(async () => {
      h.client.clear();
      h.client.setQueryData(accountQueryKeys.me(owner), { id: owner });
      return {
        ...fail(404),
        error: { message: `Cannot PATCH /v1/notifications/${notificationId}/read` },
      };
    });
    await expect(writeRead(h.scope, notificationId)).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.patch).toHaveBeenCalledOnce();
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('retries an explicitly missing inbox list URI with the same cursor and owner', async () => {
    const h = harness();
    const page = { data: [], nextCursor: null };
    h.get
      .mockResolvedValueOnce({
        ...fail(404),
        error: { message: 'Cannot GET /v1/notifications?limit=20&cursor=next' },
      })
      .mockResolvedValueOnce(ok(page));
    await expect(readInbox(h.scope, { category: 'PROGRAM' }, 'next', h.signal)).resolves.toEqual(
      page,
    );
    const options = {
      headers: { 'x-inbox-owner': owner },
      params: { query: { limit: '20', category: 'PROGRAM', cursor: 'next' } },
      signal: h.signal,
    };
    expect(h.get.mock.calls).toEqual([
      ['/v1/notifications', options],
      ['/notifications', options],
    ]);
  });

  it('does not retry a missing versioned unread URI after session replacement', async () => {
    const h = harness();
    h.get.mockImplementationOnce(async () => {
      h.client.clear();
      h.client.setQueryData(accountQueryKeys.me(owner), { id: owner });
      return { ...fail(404), error: { message: 'Cannot GET /v1/notifications/unread-count' } };
    });

    await expect(readUnread(h.scope, h.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.get).toHaveBeenCalledOnce();
  });

  it('blocks old scopes even when same owner signs in again, and never queues offline writes', async () => {
    const h = harness();
    onlineManager.setOnline(false);
    await expect(writeRead(h.scope)).rejects.toThrow('offline');
    onlineManager.setOnline(true);
    h.client.clear();
    h.client.setQueryData(accountQueryKeys.me(owner), { id: owner });
    await expect(writeRead(h.scope)).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.post).not.toHaveBeenCalled();
    expect(h.getScopedApi).not.toHaveBeenCalled();
  });
  it('discards late 401 and write completion after switching accounts', async () => {
    const h = harness();
    let finish!: (value: unknown) => void;
    h.patch.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = writeRead(h.scope, notificationId);
    h.client.clear();
    h.client.setQueryData(accountQueryKeys.me(other), { id: other });
    finish(fail(401));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.signOut).not.toHaveBeenCalled();
  });
  it('401 expires only current session; 403/409 never log out or retry', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(fail(403))
      .mockResolvedValueOnce(fail(409))
      .mockResolvedValueOnce(fail(401));
    await expect(readUnread(h.scope, h.signal)).rejects.toMatchObject({
      name: 'MobileAccessDeniedError',
    });
    await expect(readUnread(h.scope, h.signal)).rejects.toMatchObject({ status: 409 });
    expect(h.signOut).not.toHaveBeenCalled();
    await expect(readUnread(h.scope, h.signal)).rejects.toMatchObject({
      name: 'MobileSessionExpiredError',
    });
    expect(h.signOut).toHaveBeenCalledOnce();
  });
  it('checks fresh detail then assignment ownership before fixed route navigation', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(ok(item))
      .mockResolvedValueOnce(ok({ id: assignmentId, athleteId: owner }));
    expect(await h.coordinator.open({ notificationId })).toBe('opened');
    expect(h.get.mock.calls.map(([path]) => path)).toEqual([
      '/v1/notifications/{id}',
      '/v1/training-programs/assignments/{assignmentId}',
    ]);
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith({
      pathname: '/programs/[id]',
      params: { id: assignmentId },
    });
  });
  it('uses the legacy assignment URI only when the current API reports the route missing', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(ok(item))
      .mockResolvedValueOnce({
        ...fail(404),
        error: { message: 'Cannot GET /v1/training-programs/assignments/' + assignmentId },
      })
      .mockResolvedValueOnce(ok({ id: assignmentId, athleteId: owner }));
    expect(await h.coordinator.open({ notificationId })).toBe('opened');
    expect(h.get.mock.calls.slice(1)).toEqual([
      [
        '/v1/training-programs/assignments/{assignmentId}',
        { signal: expect.any(AbortSignal), params: { path: { assignmentId } } },
      ],
      [
        '/training-programs/assignments/{assignmentId}',
        { signal: expect.any(AbortSignal), params: { path: { assignmentId } } },
      ],
    ]);
  });

  it('keeps a resource-level assignment 404 final', async () => {
    const h = harness();
    h.get.mockResolvedValueOnce(ok(item)).mockResolvedValueOnce({
      ...fail(404),
      error: { message: 'Assignment not found' },
    });
    expect(await h.coordinator.open({ notificationId })).not.toBe('opened');
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it('rejects arbitrary envelope before network; denies stale detail, revoked resource, foreign target and wrong owner', async () => {
    const h = harness();
    expect(await h.coordinator.open({ notificationId, url: '/admin' })).toBe('invalid');
    expect(h.get).not.toHaveBeenCalled();
    h.get.mockResolvedValueOnce(fail(404));
    expect(await h.coordinator.open({ notificationId })).not.toBe('opened');
    h.get.mockResolvedValueOnce(ok({ ...item, target: { kind: 'URL', id: 'https://evil.test' } }));
    expect(await h.coordinator.open({ notificationId })).toBe('denied');
    h.get.mockResolvedValueOnce(ok(item)).mockResolvedValueOnce(fail(403));
    expect(await h.coordinator.open({ notificationId })).not.toBe('opened');
    h.get
      .mockResolvedValueOnce(ok(item))
      .mockResolvedValueOnce(ok({ id: assignmentId, athleteId: other }));
    expect(await h.coordinator.open({ notificationId })).toBe('denied');
    expect(h.navigate).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'never navigates after session replacement (legacy fallback: %s)',
    async (missingRoute) => {
      const h = harness();
      let finish!: (value: unknown) => void;
      h.get.mockResolvedValueOnce(ok(item)).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = h.coordinator.open({ notificationId });
      await vi.waitFor(() => expect(h.get).toHaveBeenCalledTimes(2));
      focusManager.setFocused(false);
      h.client.clear();
      h.client.setQueryData(accountQueryKeys.me(owner), { id: owner });
      focusManager.setFocused(true);
      finish(
        missingRoute
          ? {
              ...fail(404),
              error: { message: 'Cannot GET /v1/training-programs/assignments/' + assignmentId },
            }
          : ok({ id: assignmentId, athleteId: owner }),
      );
      expect(await pending).toBe('stale');
      expect(h.get).toHaveBeenCalledTimes(2);
      expect(h.navigate).not.toHaveBeenCalled();
    },
  );
});
