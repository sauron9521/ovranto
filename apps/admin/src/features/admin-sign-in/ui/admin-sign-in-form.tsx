'use client';

import {
  createBrowserSessionClient,
  postCompatibleApiRoute,
  readCompatibleApiRoute,
} from '@ovranto/api-client';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { LocaleSwitcher } from '@/shared/ui/locale-switcher';
import { verifyAdminTotp } from '../api/verify-admin-totp';

const api = createBrowserSessionClient({ baseUrl: '/backend' });
const inputClass = 'h-11 w-full rounded-md border border-input bg-background px-3';

type SignInMode = 'legacy' | 'persisted-totp';

export function AdminSignInForm({ mode = 'legacy' }: { mode?: SignInMode }) {
  const router = useRouter();
  const admin = useTranslations('admin');
  const auth = useTranslations('auth');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [awaitingTotp, setAwaitingTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (awaitingTotp && !busy) codeInput.current?.focus();
  }, [awaitingTotp, busy]);

  async function runAction(action: () => Promise<void>, onError: () => void | Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      await onError();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function discardSession(message = '') {
    try {
      if (mode === 'persisted-totp') {
        await api.POST('/v1/auth/admin-sign-out');
      } else {
        await postCompatibleApiRoute('/auth/admin-sign-out', (path) => api.POST(path));
      }
    } catch {
      // Local access stays closed when session cleanup cannot reach the API.
    }
    setAwaitingTotp(false);
    setCode('');
    setError(message);
  }

  async function openAdmin(requireVerifiedIdentity = mode === 'persisted-totp') {
    const verified = requireVerifiedIdentity
      ? await api.GET('/v1/auth/admin-session')
      : await readCompatibleApiRoute('/v1/auth/admin-session', undefined, (versioned) =>
          api.GET(versioned ? '/v1/auth/admin-session' : '/auth/admin-session'),
        );
    const identity = verified.data;
    const hasPersistedIdentity =
      typeof identity?.id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identity.id);
    if (
      verified.response.status !== 200 ||
      identity?.role !== 'ADMIN' ||
      (requireVerifiedIdentity && !hasPersistedIdentity)
    ) {
      await discardSession(admin('forbidden'));
      return;
    }
    router.replace('/');
    router.refresh();
  }

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction(
      async () => {
        const body = { email: email.trim(), password };
        if (mode === 'persisted-totp') setPassword('');
        const signedIn =
          mode === 'persisted-totp'
            ? await api.POST('/v1/auth/admin-login', { body })
            : await postCompatibleApiRoute('/auth/admin-login', (path) => api.POST(path, { body }));

        if (mode === 'persisted-totp') {
          const status = signedIn.response.status;
          if (status === 401 || status === 403 || status === 429) {
            setError(admin('signInFailed'));
            return;
          }
          // An ambiguous response may have created a pending cookie. Never
          // continue or retry the login automatically; attempt explicit cleanup.
          if (status !== 200 || signedIn.data?.mfaRequired !== true) {
            await discardSession(admin('signInUnavailable'));
            return;
          }
          setAwaitingTotp(true);
          return;
        }
        if (signedIn.response.status !== 200 || !signedIn.data) {
          setError(admin('signInFailed'));
          return;
        }
        if (signedIn.data.mfaRequired === true) {
          setPassword('');
          setAwaitingTotp(true);
          return;
        }
        if (signedIn.data.mfaRequired !== false) {
          await discardSession(admin('signInUnavailable'));
          return;
        }
        await openAdmin();
      },
      () =>
        mode === 'persisted-totp'
          ? discardSession(admin('signInUnavailable'))
          : setError(admin('signInUnavailable')),
    );
  }

  async function submitTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction(
      async () => {
        if (!/^[0-9]{6}$/.test(code)) {
          setError(admin('totpFormat'));
          return;
        }
        setCode('');
        const outcome = await verifyAdminTotp(code);
        switch (outcome) {
          case 'verified':
            await openAdmin(true);
            return;
          case 'invalid':
            setError(admin('totpInvalid'));
            return;
          case 'limited':
            setError(admin('totpLimited'));
            return;
          case 'unavailable':
            await discardSession(admin('totpUnavailable'));
        }
      },
      () => discardSession(admin('totpUnavailable')),
    );
  }

  return (
    <main id="main-content" className="mx-auto max-w-md space-y-6 px-6 py-16">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="text-3xl font-semibold">
        {awaitingTotp ? admin('totpTitle') : admin('signInTitle')}
      </h1>
      <form onSubmit={awaitingTotp ? submitTotp : submitCredentials} className="space-y-4">
        {awaitingTotp ? (
          <>
            <p id="admin-totp-description" className="text-sm text-muted-foreground">
              {admin('totpDescription')}
            </p>
            <label htmlFor="admin-totp" className="block text-sm font-medium">
              {admin('totpCode')}
            </label>
            <input
              id="admin-totp"
              ref={codeInput}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-describedby="admin-totp-description"
              required
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={busy}
              className={inputClass}
            />
          </>
        ) : (
          <>
            <label htmlFor="admin-email" className="block text-sm font-medium">
              {auth('email')}
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={busy}
              className={inputClass}
            />
            <label htmlFor="admin-password" className="block text-sm font-medium">
              {auth('password')}
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
              className={inputClass}
            />
          </>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className="h-11 w-full rounded-md bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50"
        >
          {awaitingTotp
            ? admin(busy ? 'totpVerifying' : 'totpVerify')
            : busy
              ? admin('signingIn')
              : auth('signIn')}
        </button>
        {awaitingTotp ? (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(
                () => discardSession(),
                () => undefined,
              )
            }
            className="h-11 w-full rounded-md border border-input px-4 font-semibold disabled:opacity-50"
          >
            {admin('totpRestart')}
          </button>
        ) : null}
      </form>
    </main>
  );
}
