import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { post, get, router } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  router: { replace: vi.fn(), refresh: vi.fn() },
}));

vi.mock('@ovranto/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ovranto/api-client')>()),
  createBrowserSessionClient: () => ({ POST: post, GET: get }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/shared/ui/locale-switcher', () => ({ LocaleSwitcher: () => null }));
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) => namespace + '.' + key,
}));

import AdminSignInPage from '../../src/app/sign-in/page';
import { AdminSignInForm } from '@/features/admin-sign-in';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function submit() {
  fireEvent.change(screen.getByLabelText('auth.email'), {
    target: { value: 'admin@example.test' },
  });
  fireEvent.change(screen.getByLabelText('auth.password'), {
    target: { value: 'password-example' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'auth.signIn' }));
}

describe('Admin sign-in with same-origin cookie session', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('verifies admin-purpose cookie via GET /v1/auth/admin-session before opening the Admin page', async () => {
    post.mockResolvedValue({ response: { status: 200 }, data: { mfaRequired: false } });
    get.mockResolvedValue({ response: { status: 200 }, data: { role: 'ADMIN' } });
    render(<AdminSignInPage />);

    submit();
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/'));
    expect(router.refresh).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/v1/auth/admin-login', {
      body: { email: 'admin@example.test', password: 'password-example' },
    });
    expect(get).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-session');
  });

  it('verifies the legacy session once when the v1 route is missing', async () => {
    post.mockResolvedValue({ response: { status: 200 }, data: { mfaRequired: false } });
    get
      .mockResolvedValueOnce({
        response: { status: 404 },
        error: { message: 'Cannot GET /v1/auth/admin-session' },
      })
      .mockResolvedValueOnce({ response: { status: 200 }, data: { role: 'ADMIN' } });
    render(<AdminSignInPage />);

    submit();
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/'));
    expect(get.mock.calls).toEqual([['/v1/auth/admin-session'], ['/auth/admin-session']]);
    expect(post).toHaveBeenCalledOnce();
  });

  it('denies an unauthorized v1 session without trying the old route', async () => {
    post.mockResolvedValue({ response: { status: 200 }, data: { mfaRequired: false } });
    get.mockResolvedValueOnce({ response: { status: 401 } });
    render(<AdminSignInPage />);

    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.forbidden'));
    expect(get).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-session');
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('denies non-ADMIN role and tries to discard the new session', async () => {
    post.mockResolvedValue({ response: { status: 200 }, data: { mfaRequired: false } });
    get.mockResolvedValue({ response: { status: 200 }, data: { role: 'ATHLETE' } });
    render(<AdminSignInPage />);

    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.forbidden'));
    expect(post).toHaveBeenCalledWith('/v1/auth/admin-sign-out');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('does not use a pending-MFA session or call profile on MFA challenge', async () => {
    post.mockResolvedValue({ response: { status: 200 }, data: { mfaRequired: true } });
    render(<AdminSignInPage />);

    submit();
    const code = await screen.findByLabelText('admin.totpCode');
    expect(get).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('auth.password')).toBeNull();
    const fetchProof = vi.fn().mockResolvedValue(Response.json({ mfaRequired: false }));
    vi.stubGlobal('fetch', fetchProof);
    get.mockResolvedValue({
      response: { status: 200 },
      data: { role: 'ADMIN', id: '8cfde46e-9022-4220-a9a8-41754069e13a' },
    });
    fireEvent.change(code, { target: { value: '001234' } });
    fireEvent.click(screen.getByRole('button', { name: 'admin.totpVerify' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/'));
    expect(get).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-session');
    expect(fetchProof).toHaveBeenCalledOnce();
  });

  it('handles rejected credentials without privileged navigation', async () => {
    post.mockResolvedValue({ response: { status: 401 }, data: undefined });
    render(<AdminSignInPage />);

    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.signInFailed'));
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('Admin sign-in with the persisted TOTP flow selected', () => {
  const fetchProof = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', fetchProof);
    post.mockResolvedValue({ response: { status: 200 }, data: { mfaRequired: true } });
  });

  async function begin() {
    render(<AdminSignInForm mode="persisted-totp" />);
    submit();
    return screen.findByLabelText<HTMLInputElement>('admin.totpCode');
  }

  function verify(input: HTMLInputElement, code = '012345') {
    fireEvent.change(input, { target: { value: code } });
    fireEvent.submit(input.form!);
  }

  it('accepts a leading-zero code and verifies the resulting session before navigating', async () => {
    fetchProof.mockResolvedValueOnce(Response.json({ mfaRequired: false }));
    get.mockResolvedValueOnce({
      response: { status: 200 },
      data: { id: 'f09d7567-626e-45d8-99f1-829ce4204fbd', role: 'ADMIN' },
    });
    const input = await begin();
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.autocomplete).toBe('one-time-code');
    expect(screen.queryByLabelText('auth.password')).toBeNull();
    expect(get).not.toHaveBeenCalled();

    verify(input);
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/'));
    expect(router.refresh).toHaveBeenCalledOnce();
    expect(fetchProof).toHaveBeenCalledExactlyOnceWith('/backend/v1/auth/admin-mfa/totp', {
      method: 'POST',
      credentials: 'same-origin',
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: expect.any(AbortSignal),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '012345' }),
    });
    expect(get).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-session');
  });

  it('blocks malformed codes and lets the operator retry a rejected or rate-limited code', async () => {
    fetchProof
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const input = await begin();

    verify(input, '12345x');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.totpFormat'));
    expect(fetchProof).not.toHaveBeenCalled();
    verify(input);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.totpInvalid'));
    expect(input.value).toBe('');
    verify(input, '123456');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.totpLimited'));
    expect(post).toHaveBeenCalledOnce();
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('clears the challenge when the operator starts over and leaves the old password blank', async () => {
    await begin();
    fireEvent.click(screen.getByRole('button', { name: 'admin.totpRestart' }));
    const passwordInput = await screen.findByLabelText<HTMLInputElement>('auth.password');
    expect(passwordInput.value).toBe('');
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(fetchProof).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([200, 204, 502])(
    'discards an ambiguous persisted login response (%i) without keeping the password',
    async (status) => {
      post.mockResolvedValueOnce({ response: { status }, data: undefined });
      render(<AdminSignInForm mode="persisted-totp" />);
      submit();

      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toBe('admin.signInUnavailable'),
      );
      expect(screen.getByLabelText<HTMLInputElement>('auth.password').value).toBe('');
      expect(post.mock.calls).toEqual([
        [
          '/v1/auth/admin-login',
          { body: { email: 'admin@example.test', password: 'password-example' } },
        ],
        ['/v1/auth/admin-sign-out'],
      ]);
      expect(screen.queryByLabelText('admin.totpCode')).toBeNull();
      expect(fetchProof).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    },
  );

  it.each([401, 403, 429])(
    'clears credentials after a rejected persisted login (%i)',
    async (status) => {
      post.mockResolvedValueOnce({ response: { status }, data: undefined });
      render(<AdminSignInForm mode="persisted-totp" />);
      submit();

      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.signInFailed'));
      expect(screen.getByLabelText<HTMLInputElement>('auth.password').value).toBe('');
      expect(post).toHaveBeenCalledOnce();
      expect(fetchProof).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    },
  );

  it('keeps access closed and clears the password even if login and cleanup both fail', async () => {
    post.mockRejectedValueOnce(new Error('login interrupted'));
    post.mockRejectedValueOnce(new Error('cleanup interrupted'));
    render(<AdminSignInForm mode="persisted-totp" />);
    submit();

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('admin.signInUnavailable'),
    );
    expect(screen.getByLabelText<HTMLInputElement>('auth.password').value).toBe('');
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('rejects a password-only response in persisted mode', async () => {
    post.mockResolvedValueOnce({ response: { status: 200 }, data: { mfaRequired: false } });
    render(<AdminSignInForm mode="persisted-totp" />);
    submit();

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('admin.signInUnavailable'),
    );
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('fails closed when TOTP returns an unusable success response', async () => {
    fetchProof.mockResolvedValueOnce(Response.json({ mfaRequired: true }));
    verify(await begin());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('admin.totpUnavailable'),
    );
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    { mfaRequired: false, unexpected: true },
    { mfaRequired: 'false' },
    [{ mfaRequired: false }],
    {},
  ])('rejects a non-contract TOTP proof response: %j', async (body) => {
    fetchProof.mockResolvedValueOnce(Response.json(body));
    verify(await begin());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('admin.totpUnavailable'),
    );
    expect(fetchProof).toHaveBeenCalledOnce();
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('discards the session when proof returns malformed JSON', async () => {
    fetchProof.mockResolvedValueOnce(new Response('{', { status: 200 }));
    verify(await begin());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('admin.totpUnavailable'),
    );
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('bounds TOTP verification and fails closed without replay when its signal aborts', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    try {
      fetchProof.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('proof timed out')), {
              once: true,
            });
          }),
      );
      verify(await begin());
      await waitFor(() => expect(fetchProof).toHaveBeenCalledOnce());
      expect(timeout).toHaveBeenCalledWith(5000);
      expect(fetchProof.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
      controller.abort();

      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toBe('admin.totpUnavailable'),
      );
      expect(screen.queryByLabelText('admin.totpCode')).toBeNull();
      expect(fetchProof).toHaveBeenCalledOnce();
      expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
      expect(get).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    } finally {
      timeout.mockRestore();
    }
  });

  it('discards the session after an ambiguous TOTP transport failure', async () => {
    fetchProof.mockRejectedValueOnce(new Error('network interruption'));
    verify(await begin());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('admin.totpUnavailable'),
    );
    expect(screen.queryByLabelText('admin.totpCode')).toBeNull();
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(get).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    { role: 'ADMIN' },
    { id: '', role: 'ADMIN' },
    { id: 'not-a-uuid', role: 'ADMIN' },
    { id: 123, role: 'ADMIN' },
    { id: 'f09d7567-626e-45d8-99f1-829ce4204fbd', role: 'ATHLETE' },
  ])('rejects an invalid persisted session identity after TOTP: %j', async (data) => {
    fetchProof.mockResolvedValueOnce(Response.json({ mfaRequired: false }));
    get.mockResolvedValueOnce({ response: { status: 200 }, data });
    verify(await begin());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.forbidden'));
    expect(get).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-session');
    expect(fetchProof).toHaveBeenCalledOnce();
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(screen.queryByLabelText('admin.totpCode')).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('rejects an unavailable v1 session after proof without falling back to legacy authority', async () => {
    fetchProof.mockResolvedValueOnce(Response.json({ mfaRequired: false }));
    get.mockResolvedValueOnce({
      response: { status: 404 },
      error: { message: 'Cannot GET /v1/auth/admin-session' },
    });
    verify(await begin());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('admin.forbidden'));
    expect(get).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-session');
    expect(post).toHaveBeenLastCalledWith('/v1/auth/admin-sign-out');
    expect(router.replace).not.toHaveBeenCalled();
  });
});
