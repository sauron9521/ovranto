'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useFormatter, useTranslations } from 'next-intl';

import { Button } from '@shared/ui/button';
import type { DeletionStatus } from '../api/deletion-receipt';

type Props = {
  accountId: string;
  initialStatus: DeletionStatus;
  refreshAction: (accountId: string) => Promise<DeletionStatus>;
  submitAction: (
    accountId: string,
    password: string,
    confirmed: boolean,
  ) => Promise<DeletionStatus>;
};

export function PrivacyCenter({ accountId, initialStatus, refreshAction, submitAction }: Props) {
  const t = useTranslations('web.privacyCenter');
  const format = useFormatter();
  const passwordId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmationId = useId();
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    // Explicit confirmation is valid only for the current visible page.
    // Clear both uncontrolled inputs on hiding and return, including bfcache.
    const clearForm = () => formRef.current?.reset();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) clearForm();
    };
    document.addEventListener('visibilitychange', clearForm);
    window.addEventListener('pagehide', clearForm);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', clearForm);
      window.removeEventListener('pagehide', clearForm);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  async function run(action: () => Promise<DeletionStatus>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      setStatus(await action());
    } catch {
      setStatus({ kind: 'unavailable' });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (document.visibilityState !== 'visible') {
      event.currentTarget.reset();
      return;
    }
    if (inFlight.current || status.kind !== 'ready' || status.request) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = passwordInput.current?.value;
    const confirmed = values.get('confirm') === 'on';
    if (typeof password !== 'string' || !password.trim() || !confirmed) return;
    // Never put a password in React state, query cache, or local storage.
    form.reset();
    void run(() => submitAction(accountId, password, confirmed));
  }

  const receipt = status.kind === 'ready' ? status.request : null;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <Link
        href="/profile/settings"
        className="inline-flex min-h-11 items-center text-sm underline"
      >
        ← {t('back')}
      </Link>
      <h1 className="text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <section className="space-y-3 rounded-2xl border bg-card p-5 sm:p-6">
        <h2 className="text-xl font-semibold">{t('dataTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('dataDescription')}</p>
        <ul className="space-y-2 text-sm">
          <li>
            <Link className="underline" href="/athlete/trainers">
              {t('trainerAccess')}
            </Link>
          </li>
          <li>
            <Link className="underline" href="/workouts">
              {t('workoutHistory')}
            </Link>
          </li>
          <li>
            <Link className="underline" href="/profile/measurements">
              {t('measurements')}
            </Link>
          </li>
        </ul>
      </section>
      <section
        aria-labelledby="deletion-heading"
        className="space-y-4 rounded-2xl border bg-card p-5 sm:p-6"
      >
        <h2 id="deletion-heading" className="text-xl font-semibold">
          {t('deletionTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('deletionExplanation')}</p>
        {receipt && (
          <div role="status" className="space-y-2 rounded-lg border p-4">
            <p className="font-medium">{t('requested')}</p>
            <p className="text-sm">{t('receiptId', { id: receipt.id })}</p>
            <p className="text-sm">
              {t('requestedAt', {
                date: format.dateTime(new Date(receipt.requestedAt), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                }),
              })}
            </p>
          </div>
        )}
        {status.kind === 'ready' && !receipt && (
          <form ref={formRef} method="post" onSubmit={submit} className="space-y-4">
            <fieldset disabled={busy} className="space-y-4">
              <p className="text-sm">{t('noRequest')}</p>
              <div className="space-y-1">
                <label htmlFor={passwordId} className="block text-sm font-medium">
                  {t('password')}
                </label>
                <input
                  id={passwordId}
                  ref={passwordInput}
                  type="password"
                  autoComplete="current-password"
                  required
                  className="min-h-11 w-full rounded-md border bg-background px-3"
                />
              </div>
              <label htmlFor={confirmationId} className="flex gap-3 text-sm">
                <input
                  id={confirmationId}
                  type="checkbox"
                  name="confirm"
                  required
                  className="mt-1 size-4 shrink-0"
                />
                {t('confirm')}
              </label>
              <Button type="submit" variant="destructive" disabled={busy}>
                {t('submit')}
              </Button>
            </fieldset>
          </form>
        )}
        {status.kind !== 'ready' && (
          <p role="alert" className="text-sm text-destructive">
            {t(status.kind)}
          </p>
        )}
        {busy && (
          <p role="status" className="text-sm">
            {t('pending')}
          </p>
        )}
        {status.kind !== 'scopeChanged' && status.kind !== 'unauthenticated' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              formRef.current?.reset();
              void run(() => refreshAction(accountId));
            }}
          >
            {t('refresh')}
          </Button>
        )}
        {status.kind === 'unauthenticated' && (
          <Link href="/login" className="underline">
            {t('signIn')}
          </Link>
        )}
      </section>
    </main>
  );
}
