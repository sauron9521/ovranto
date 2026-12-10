import { AsyncFeedback, BrandLogo, Card } from '@ovranto/ui-web';
import Link from 'next/link';
import { cookies, headers } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';

import { AdminSignOutButton } from '@/features/admin-sign-out';
import { accountIdPattern } from '@/shared/api/admin-account-id';
import {
  directoryFilterParams,
  directoryPageHref,
  parseDirectoryFilters,
} from '@/shared/api/admin-directory';
import { readAdminSession } from '@/shared/api/admin-session';
import { readAdminUserDetail } from '@/shared/api/admin-user-detail';
import { parseThemePreference, THEME_COOKIE_NAME } from '@/shared/lib/theme-preference';
import { AdminNotificationBell } from '@/features/notifications/bell';
import { AdminRetryForm } from '@/shared/ui/admin-retry-form';
import { AdminSignInLink } from '@/shared/ui/admin-sign-in-link';
import { LocaleSwitcher } from '@/shared/ui/locale-switcher';
import { ThemeSwitcher } from '@/shared/ui/theme-switcher';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function AdminUserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [admin, t, users, common, locale] = await Promise.all([
    getTranslations('admin'),
    getTranslations('admin.users.detail'),
    getTranslations('admin.users'),
    getTranslations('common'),
    getLocale(),
  ]);
  const cookieHeader = (await headers()).get('cookie') ?? '';
  const session = await readAdminSession(cookieHeader);
  const { id } = await params;
  const { retry: retryAttempt, ...directoryParams } = (await searchParams) ?? {};
  const directory = parseDirectoryFilters(directoryParams);
  const backHref =
    directory.kind === 'valid'
      ? directoryPageHref(directory.filters, directory.filters.page)
      : '/users';
  const retryFields =
    directory.kind === 'valid' ? directoryFilterParams(directory.filters) : new URLSearchParams();
  if (directory.kind === 'valid' && directory.filters.page !== 1)
    retryFields.set('page', String(directory.filters.page));
  const retry = accountIdPattern.test(id) && (
    <AdminRetryForm action={`/users/${id}#user-detail-title`} label={common('retry')}>
      {Array.from(retryFields, ([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {/* Change the query to force a server read before focusing the heading. */}
      <input type="hidden" name="retry" value={retryAttempt === '1' ? '0' : '1'} />
    </AdminRetryForm>
  );

  if (session.kind !== 'admin') {
    const copy = {
      unauthenticated: admin('unauthenticated'),
      forbidden: admin('forbidden'),
      unavailable: admin('unavailable'),
    };
    return (
      <main id="main-content" role="alert" className="mx-auto max-w-3xl space-y-3 px-6 py-16">
        <h1 id="user-detail-title" tabIndex={-1} className="text-2xl font-semibold">
          {admin('unavailableTitle')}
        </h1>
        <p className="text-muted-foreground">{copy[session.kind]}</p>
        {session.kind === 'unauthenticated' && <AdminSignInLink />}
        {session.kind === 'unavailable' && retry}
      </main>
    );
  }

  // This fetch is never made for unauthenticated/non-ADMIN sessions. The Nest
  // endpoint separately checks the persisted allowlisted operator permission.
  const result = await readAdminUserDetail(cookieHeader, id);

  const theme = parseThemePreference((await cookies()).get(THEME_COOKIE_NAME)?.value);
  const explanations = {
    unauthenticated: [t('expiredTitle'), t('expiredDescription')],
    forbidden: [t('forbiddenTitle'), t('forbiddenDescription')],
    'not-found': [t('notFoundTitle'), t('notFoundDescription')],
    invalid: [t('notFoundTitle'), t('notFoundDescription')],
    unavailable: [t('unavailableTitle'), t('unavailableDescription')],
  } as const;

  const format = (date: string) =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'uk-UA', {
      dateStyle: 'long',
      timeZone: 'UTC',
    }).format(new Date(date));
  const user = result.kind === 'ready' ? result.user : null;
  const failure = result.kind === 'ready' ? null : explanations[result.kind];

  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-card px-5 py-4 sm:px-8">
        <Link href="/" aria-label={users('back')}>
          <BrandLogo showTagline={false} />
        </Link>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <AdminNotificationBell owner={session.id} />
          <LocaleSwitcher />
          <ThemeSwitcher
            initialTheme={theme}
            labels={{
              title: admin('themeLabel'),
              system: admin('themeSystem'),
              light: admin('themeLight'),
              dark: admin('themeDark'),
            }}
          />
          <AdminSignOutButton />
        </div>
      </header>
      <main id="main-content" className="mx-auto max-w-4xl space-y-7 px-5 py-9 sm:px-8">
        <div className="space-y-3">
          <Link
            href={backHref}
            className="inline-flex rounded-md text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t('back')}
          </Link>
          <h1 id="user-detail-title" tabIndex={-1} className="text-3xl font-bold tracking-tight">
            {t('title')}
          </h1>
          <p className="text-muted-foreground">{t('description')}</p>
        </div>
        <Card className="space-y-5 p-5 sm:p-6">
          {!user ? (
            <AsyncFeedback state="error" message={failure?.[0] ?? ''} className="border-0 p-0">
              <p className="mt-1 text-muted-foreground">{failure?.[1]}</p>
              {result.kind === 'unauthenticated' && <AdminSignInLink />}
              {result.kind === 'unavailable' && retry}
            </AsyncFeedback>
          ) : (
            <section aria-label={t('accountDetails')}>
              <h2 className="mb-6 text-xl font-semibold">{user.email}</h2>
              <dl className="grid gap-x-7 gap-y-5 sm:grid-cols-2">
                {[
                  [t('id'), user.id],
                  [users('email'), user.email],
                  [
                    users('role'),
                    { ATHLETE: users('athlete'), TRAINER: users('trainer'), ADMIN: users('admin') }[
                      user.role
                    ],
                  ],
                  [
                    users('status'),
                    user.status === 'SUSPENDED' ? users('suspended') : users('active'),
                  ],
                  [t('emailVerified'), user.emailVerified ? t('verified') : t('notVerified')],
                  [users('joined'), format(user.createdAt)],
                  [t('updated'), format(user.updatedAt)],
                ].map(([name, value]) => (
                  <div key={name} className="min-w-0 space-y-1 border-b border-border pb-4">
                    <dt className="text-xs font-semibold tracking-wide text-muted-foreground">
                      {name}
                    </dt>
                    <dd className="break-words text-sm font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-7 text-sm text-muted-foreground">{t('readOnly')}</p>
            </section>
          )}
        </Card>
      </main>
    </div>
  );
}
