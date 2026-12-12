'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';

import { useAuthFailure } from '@shared/api/use-auth-failure';
import { Button } from '@shared/ui/button';
import { useUpdateProfileMutation, ProfileMutationError } from '../api/profile-mutations';
import { profileQueryOptions, ProfileRequestError } from '../api/profile-query';
import { ProfileAvatar } from './profile-avatar';
import {
  buildProfilePatch,
  createProfileSchema,
  getProfileErrorKey,
  toProfileDraft,
  type ProfileDraft,
} from '../lib/profile-form';

const fields: { key: keyof ProfileDraft; type?: string; placeholder?: string }[] = [
  { key: 'firstName' },
  { key: 'lastName' },
  { key: 'displayName' },
  { key: 'birthday', type: 'date' },
  { key: 'height', type: 'number' },
  { key: 'weight', type: 'number' },
  { key: 'timezone', placeholder: 'Europe/Kyiv' },
];

const emptyProfile: ProfileDraft = {
  firstName: '',
  lastName: '',
  displayName: '',
  birthday: '',
  height: '',
  weight: '',
  timezone: 'Europe/Kyiv',
};

export function ProfileEditor() {
  const t = useTranslations('web.profile');
  const measurements = useTranslations('web.measurements');
  const schema = useMemo(
    () =>
      createProfileSchema({
        nameTooLong: t('nameTooLong'),
        heightInvalid: t('heightInvalid'),
        weightInvalid: t('weightInvalid'),
        birthdayInvalid: t('birthdayInvalid'),
        timezoneRequired: t('timezoneRequired'),
        timezoneTooLong: t('timezoneTooLong'),
        timezoneInvalid: t('timezoneInvalid'),
      }),
    [t],
  );
  const query = useQuery(profileQueryOptions());
  const account = query.data ?? null;
  const mutation = useUpdateProfileMutation(account?.id);
  const onAuthFailure = useAuthFailure();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const unauthenticated =
    (query.error instanceof ProfileRequestError && query.error.status === 401) ||
    (mutation.error instanceof ProfileMutationError && mutation.error.status === 401);
  const loading = query.isPending || (query.isFetching && !account);
  const localizeFailure = (failure: unknown, fallback: 'loadError' | 'requestFailed') => {
    if (failure instanceof ProfileRequestError || failure instanceof ProfileMutationError) {
      return failure.status === undefined ? t('network') : t(getProfileErrorKey(failure.status));
    }
    return t(fallback);
  };
  const message =
    error ??
    (mutation.isError
      ? localizeFailure(mutation.error, 'requestFailed')
      : query.isError
        ? localizeFailure(query.error, 'loadError')
        : null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<ProfileDraft>({
    resolver: zodResolver(schema),
    defaultValues: emptyProfile,
    mode: 'onBlur',
    reValidateMode: 'onChange',
  });

  const busy = isSubmitting || mutation.isPending;

  useEffect(() => {
    if (query.data) {
      // Avatar reloads must not overwrite unsaved form changes.
      reset(toProfileDraft(query.data), { keepDirtyValues: true });
    }
  }, [query.data, reset]);

  useEffect(() => {
    if (query.error instanceof ProfileRequestError) {
      onAuthFailure(query.error);
    }
  }, [query.error, onAuthFailure]);

  async function loadProfile(): Promise<boolean> {
    const result = await query.refetch();
    return result.isSuccess;
  }

  async function submit(values: ProfileDraft) {
    // React Hook Form sets isSubmitting before invoking this callback.
    if (!account || mutation.isPending) return;
    const result = buildProfilePatch(values, schema);
    if (!result.data) {
      setError(result.error ?? t('invalid'));
      return;
    }

    setSuccess(false);
    setError(null);
    mutation.reset();
    try {
      await mutation.mutateAsync(result.data);
      const updated = await query.refetch();
      if (!updated.isSuccess) {
        setError(t('refetchError'));
        return;
      }
      reset(toProfileDraft(updated.data));
      setSuccess(true);
    } catch {
      // Mutation state holds safe status-specific errors and preserves user edits.
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold">{t('title')}</h1>
        {account && !unauthenticated && (
          <div className="flex flex-wrap gap-2">
            <Link
              href="/profile/measurements"
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              {measurements('title')}
            </Link>
            <Link
              href="/profile/settings"
              className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              {t('appSettings')}
            </Link>
          </div>
        )}
      </div>
      {loading && <p role="status">{t('loading')}</p>}
      {unauthenticated && (
        <p role="alert">
          {t('signedOut')}{' '}
          <Link className="underline" href="/login">
            {t('signIn')}
          </Link>
          .
        </p>
      )}
      {message && !unauthenticated && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {success && !message && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {!unauthenticated && account && (
        <ProfileAvatar
          accountId={account.id}
          avatarUrl={account.profile?.avatarUrl}
          displayName={account.profile?.displayName || account.profile?.firstName || ''}
          email={account.email}
          onChanged={loadProfile}
        />
      )}
      {!unauthenticated && account && (
        <form
          onSubmit={handleSubmit(submit)}
          noValidate
          className="space-y-5 rounded-xl border p-6"
        >
          <p className="text-sm text-muted-foreground">
            {t('email')}: {account.email}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map(({ key, type = 'text', placeholder }) => (
              <div key={key} className="space-y-2">
                <label htmlFor={key} className="block text-sm font-medium">
                  {t(key)}
                </label>
                <input
                  id={key}
                  type={type}
                  placeholder={placeholder ?? (type === 'text' ? t(key) : undefined)}
                  step={type === 'number' ? '0.01' : undefined}
                  min={key === 'height' ? 50 : key === 'weight' ? 1 : undefined}
                  max={key === 'height' ? 300 : key === 'weight' ? 600 : undefined}
                  maxLength={type === 'text' ? 100 : undefined}
                  disabled={busy}
                  aria-invalid={Boolean(errors[key])}
                  aria-describedby={errors[key] ? `${key}-error` : undefined}
                  {...register(key, {
                    onChange: () => {
                      setSuccess(false);
                      setError(null);
                      mutation.reset();
                    },
                  })}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                />
                {errors[key] && (
                  <p id={`${key}-error`} role="alert" className="text-xs text-destructive">
                    {errors[key].message}
                  </p>
                )}
              </div>
            ))}
          </div>
          <Button disabled={busy || !isDirty} type="submit">
            {busy ? t('saving') : t('save')}
          </Button>
        </form>
      )}
      {!loading && !account && !unauthenticated && (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t('retry')}
        </Button>
      )}
    </main>
  );
}
