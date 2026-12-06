import type { PropsWithChildren } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider, useAuth } from '@/features/auth';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/shared/api/client', () => ({
  createMobileApi: () => ({ GET: mocks.get, POST: mocks.post }),
}));
vi.mock('@/features/auth/model/refresh-token-store', () => ({
  refreshTokenStore: { read: mocks.read, write: mocks.write, remove: mocks.remove },
}));

const privateData = {
  lock: vi.fn(),
  verified: vi.fn(async () => undefined),
  end: vi.fn(async () => undefined),
};

const account = { id: 'athlete-a', role: 'ATHLETE' };
const grants = { athlete: true, trainer: false, admin: false };
const ok = (data: unknown) => ({ response: { status: 200 }, data });
const tokens = { accessToken: 'access', refreshToken: 'refresh', expiresIn: 900 };

function missingRoute(path: string, method = 'GET') {
  return { response: { status: 404 }, error: { message: `Cannot ${method} ${path}` } };
}

function deferred<T = ReturnType<typeof ok>>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function harness() {
  let change: ((state: AppStateStatus) => void) | undefined;
  vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    change = listener;
    return {
      remove: () => {
        change = undefined;
      },
    };
  });
  const client = createMobileQueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <AuthProvider privateData={privateData}>{children}</AuthProvider>
    </QueryClientProvider>
  );
  const hook = await renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(hook.result.current.restoring).toBe(false));
  await act(async () => {
    expect(await hook.result.current.signIn('athlete@example.test', 'secret')).toEqual({
      success: true,
    });
  });
  expect(hook.result.current.capabilities).toEqual(grants);
  expect(privateData.end).toHaveBeenCalledOnce();
  expect(privateData.verified).toHaveBeenCalledExactlyOnceWith(account.id, grants);
  privateData.end.mockClear();
  privateData.verified.mockClear();
  privateData.lock.mockClear();
  return {
    ...hook,
    client,
    async emit(state: AppStateStatus) {
      await act(async () => {
        expect(change).toBeDefined();
        change?.(state);
      });
    },
    async dispose() {
      await hook.unmount();
      client.clear();
    },
  };
}

describe('auth foreground account-cache lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    privateData.verified.mockResolvedValue(undefined);
    privateData.end.mockResolvedValue(undefined);
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://staging.example.test');
    mocks.read.mockResolvedValue(null);
    mocks.write.mockResolvedValue(undefined);
    mocks.remove.mockResolvedValue(undefined);
    mocks.get.mockImplementation(async (path: string) =>
      ok(path === '/v1/users/me' ? account : grants),
    );
    mocks.post.mockResolvedValue(ok(tokens));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('restores only the current account marker after live grants verify on resume', async () => {
    const h = await harness();
    const key = accountQueryKeys.me(account.id);
    const workoutKey = accountQueryKeys.workoutDetail(account.id, 'workout-a');
    try {
      h.client.setQueryData(workoutKey, { status: 'PENDING' });
      await h.emit('background');
      expect(privateData.lock).toHaveBeenCalledOnce();
      expect(privateData.end).not.toHaveBeenCalled();
      expect(h.result.current.capabilities).toBeNull();
      expect(h.client.getQueryData(key)).toBeUndefined();
      expect(h.client.getQueryData(workoutKey)).toBeUndefined();

      const check = deferred();
      mocks.get.mockReturnValueOnce(check.promise);
      await h.emit('active');
      expect(h.client.getQueryData(key)).toBeUndefined();
      expect(h.result.current.capabilities).toBeNull();

      expect(privateData.verified).not.toHaveBeenCalled();
      await act(async () => check.resolve(ok(grants)));
      await waitFor(() => expect(h.result.current.capabilities).toEqual(grants));
      expect(privateData.verified).toHaveBeenCalledExactlyOnceWith(account.id, grants);
      expect(h.client.getQueryData(key)).toEqual(account);
      expect(h.client.getQueryState(key)?.dataUpdatedAt).toBe(0);
      expect(h.client.getQueryData(workoutKey)).toBeUndefined();
      expect(h.client.getQueryData(accountQueryKeys.me('other-account'))).toBeUndefined();
      expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
        '/v1/users/me',
        '/v1/users/me/capabilities',
        '/v1/users/me/capabilities',
      ]);
    } finally {
      await h.dispose();
    }
  });

  it('verifies the profile and capabilities through legacy GETs on an older API', async () => {
    mocks.get
      .mockResolvedValueOnce(missingRoute('/v1/users/me'))
      .mockResolvedValueOnce(ok(account))
      .mockResolvedValueOnce(missingRoute('/v1/users/me/capabilities'))
      .mockResolvedValueOnce(ok(grants));

    const h = await harness();
    try {
      expect(h.result.current.account).toEqual(account);
      expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
        '/v1/users/me',
        '/users/me',
        '/v1/users/me/capabilities',
        '/users/me/capabilities',
      ]);
      expect(mocks.post.mock.calls.map(([path]) => path)).toEqual(['/v1/auth/token']);
    } finally {
      await h.dispose();
    }
  });

  it('issues and revokes tokens on an older API after explicit missing-route responses', async () => {
    mocks.post.mockResolvedValueOnce(missingRoute('/v1/auth/token', 'POST'));
    const h = await harness();
    try {
      mocks.post
        .mockResolvedValueOnce(missingRoute('/v1/auth/token/revoke', 'POST'))
        .mockResolvedValueOnce({ response: { status: 204 } });
      await act(async () => h.result.current.signOut());

      const credentials = { body: { email: 'athlete@example.test', password: 'secret' } };
      const logout = { body: { refreshToken: tokens.refreshToken } };
      expect(mocks.post.mock.calls).toEqual([
        ['/v1/auth/token', credentials],
        ['/auth/token', credentials],
        ['/v1/auth/token/revoke', logout],
        ['/auth/token/revoke', logout],
      ]);
      expect(mocks.remove).toHaveBeenCalledOnce();
      expect(h.result.current.account).toBeNull();
    } finally {
      await h.dispose();
    }
  });

  it.each([ok(grants), missingRoute('/v1/users/me/capabilities')])(
    'discards obsolete foreground verification with HTTP $response.status',
    async (result) => {
      const h = await harness();
      const key = accountQueryKeys.me(account.id);
      try {
        await h.emit('background');
        const check = deferred<typeof result>();
        mocks.get.mockReturnValueOnce(check.promise);
        await h.emit('active');
        await h.emit('background');
        await act(async () => check.resolve(result));
        expect(h.client.getQueryData(key)).toBeUndefined();
        expect(h.result.current.capabilities).toBeNull();
        expect(privateData.verified).not.toHaveBeenCalled();
        expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
          '/v1/users/me',
          '/v1/users/me/capabilities',
          '/v1/users/me/capabilities',
        ]);
      } finally {
        await h.dispose();
      }
    },
  );

  it('does not restore private cache after logout during a pending foreground check', async () => {
    const h = await harness();
    try {
      await h.emit('background');
      const check = deferred();
      mocks.get.mockReturnValueOnce(check.promise);
      await h.emit('active');
      await act(async () => h.result.current.signOut());
      expect(privateData.end).toHaveBeenCalledOnce();
      await act(async () => check.resolve(ok(grants)));
      expect(h.result.current.account).toBeNull();
      expect(h.result.current.capabilities).toBeNull();
      expect(h.client.getQueryCache().getAll()).toHaveLength(0);
      expect(privateData.verified).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('keeps the cache locked after a failed grant verification', async () => {
    const h = await harness();
    try {
      await h.emit('background');
      mocks.get.mockResolvedValueOnce({ response: { status: 503 } });
      await h.emit('active');
      await waitFor(() => expect(h.result.current.recoveryAvailable).toBe(true));
      expect(h.result.current.account).toBeNull();
      expect(h.result.current.capabilities).toBeNull();
      expect(h.client.getQueryCache().getAll()).toHaveLength(0);
      expect(privateData.end).not.toHaveBeenCalled();
      expect(privateData.verified).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });
  it('revokes local access when foreground grants explicitly deny mobile access', async () => {
    const h = await harness();
    try {
      await h.emit('inactive');
      mocks.get.mockResolvedValueOnce(ok({ athlete: false, trainer: false, admin: true }));
      await h.emit('active');
      await waitFor(() => expect(h.result.current.account).toBeNull());
      expect(h.result.current.capabilities).toBeNull();
      expect(h.result.current.recoveryAvailable).toBe(false);
      expect(h.client.getQueryCache().getAll()).toHaveLength(0);
      expect(mocks.remove).toHaveBeenCalled();
      expect(privateData.end).toHaveBeenCalledOnce();
    } finally {
      await h.dispose();
    }
  });

  it.each([false, true])(
    'keeps startup locked until live grants verify (legacy API: %s)',
    async (legacy) => {
      mocks.read.mockResolvedValueOnce('stored-refresh');
      if (legacy) mocks.post.mockResolvedValueOnce(missingRoute('/v1/auth/token/refresh', 'POST'));
      const pending = deferred();
      mocks.get.mockResolvedValueOnce(ok(account)).mockReturnValueOnce(pending.promise);
      const client = createMobileQueryClient();
      const wrapper = ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>
          <AuthProvider privateData={privateData}>{children}</AuthProvider>
        </QueryClientProvider>
      );
      const hook = await renderHook(() => useAuth(), { wrapper });
      try {
        await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/v1/users/me/capabilities'));
        expect(hook.result.current.restoring).toBe(true);
        expect(hook.result.current.account).toBeNull();
        expect(hook.result.current.capabilities).toBeNull();
        expect(client.getQueryData(accountQueryKeys.me(account.id))).toBeUndefined();
        expect(privateData.verified).not.toHaveBeenCalled();
        expect(privateData.end).not.toHaveBeenCalled();
        await act(async () => pending.resolve(ok(grants)));
        await waitFor(() => expect(hook.result.current.restoring).toBe(false));
        expect(hook.result.current.account).toEqual(account);
        expect(hook.result.current.capabilities).toEqual(grants);
        expect(client.getQueryData(accountQueryKeys.me(account.id))).toEqual(account);
        expect(privateData.verified).toHaveBeenCalledExactlyOnceWith(account.id, grants);
        const body = { body: { refreshToken: 'stored-refresh' } };
        expect(mocks.post.mock.calls).toEqual(
          legacy
            ? [
                ['/v1/auth/token/refresh', body],
                ['/auth/token/refresh', body],
              ]
            : [['/v1/auth/token/refresh', body]],
        );
        expect(mocks.write).toHaveBeenCalledExactlyOnceWith(tokens.refreshToken);
      } finally {
        await hook.unmount();
        client.clear();
      }
    },
  );

  it('does not fall back to legacy refresh if logout wins while v1 is pending', async () => {
    mocks.read.mockResolvedValueOnce('stored-refresh');
    const missing = missingRoute('/v1/auth/token/refresh', 'POST');
    const rotation = deferred<typeof missing>();
    mocks.post
      .mockReturnValueOnce(rotation.promise)
      .mockResolvedValueOnce({ response: { status: 204 } });
    const client = createMobileQueryClient();
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <AuthProvider privateData={privateData}>{children}</AuthProvider>
      </QueryClientProvider>
    );
    const hook = await renderHook(() => useAuth(), { wrapper });
    try {
      await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
      await act(async () => hook.result.current.signOut());
      await act(async () => rotation.resolve(missing));
      await waitFor(() => expect(hook.result.current.restoring).toBe(false));

      const body = { body: { refreshToken: 'stored-refresh' } };
      expect(mocks.post.mock.calls).toEqual([
        ['/v1/auth/token/refresh', body],
        ['/v1/auth/token/revoke', body],
      ]);
      expect(mocks.write).not.toHaveBeenCalled();
      expect(mocks.get).not.toHaveBeenCalled();
      expect(hook.result.current.account).toBeNull();
    } finally {
      await hook.unmount();
      client.clear();
    }
  });

  it('keeps the stored credential and makes one request when refresh loses its response', async () => {
    mocks.read.mockResolvedValueOnce('stored-refresh');
    mocks.post.mockRejectedValueOnce(new TypeError('connection lost'));
    const client = createMobileQueryClient();
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <AuthProvider privateData={privateData}>{children}</AuthProvider>
      </QueryClientProvider>
    );
    const hook = await renderHook(() => useAuth(), { wrapper });
    try {
      await waitFor(() => expect(hook.result.current.restoring).toBe(false));
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith('/v1/auth/token/refresh', {
        body: { refreshToken: 'stored-refresh' },
      });
      expect(mocks.write).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
      expect(mocks.get).not.toHaveBeenCalled();
      expect(hook.result.current.account).toBeNull();
    } finally {
      await hook.unmount();
      client.clear();
    }
  });

  it('retries a transient startup verification failure without replaying refresh', async () => {
    mocks.read.mockResolvedValueOnce('stored-refresh');
    mocks.get.mockResolvedValueOnce({ response: { status: 503 } });
    const client = createMobileQueryClient();
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <AuthProvider privateData={privateData}>{children}</AuthProvider>
      </QueryClientProvider>
    );
    const hook = await renderHook(() => useAuth(), { wrapper });
    try {
      await waitFor(() => expect(hook.result.current.restoring).toBe(false));
      expect(hook.result.current.recoveryAvailable).toBe(true);
      expect(privateData.end).not.toHaveBeenCalled();
      expect(privateData.verified).not.toHaveBeenCalled();
      expect(hook.result.current.account).toBeNull();
      expect(hook.result.current.capabilities).toBeNull();
      await act(async () => {
        expect(await hook.result.current.retryVerification()).toEqual({ success: true });
      });
      expect(hook.result.current.account).toEqual(account);
      expect(hook.result.current.capabilities).toEqual(grants);
      expect(hook.result.current.recoveryAvailable).toBe(false);
      expect(privateData.verified).toHaveBeenCalledExactlyOnceWith(account.id, grants);
      expect(mocks.post.mock.calls.map(([path]) => path)).toEqual(['/v1/auth/token/refresh']);
    } finally {
      await hook.unmount();
      client.clear();
    }
  });
});
