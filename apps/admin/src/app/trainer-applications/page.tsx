import { AsyncFeedback, Card } from '@ovranto/ui-web';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';

import { AdminSignOutButton } from '@/features/admin-sign-out';
import { readAdminSession } from '@/shared/api/admin-session';
import { readAdminTrainerReviewQueue } from '@/shared/api/admin-trainer-review';
import { AdminRetryForm } from '@/shared/ui/admin-retry-form';
import { AdminSignInLink } from '@/shared/ui/admin-sign-in-link';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function AdminTrainerApplicationsPage() {
  const [t, common, locale, requestHeaders] = await Promise.all([
    getTranslations('admin.trainerReview'),
    getTranslations('common'),
    getLocale(),
    headers(),
  ]);
  const cookie = requestHeaders.get('cookie') ?? '';
  const session = await readAdminSession(cookie);
  const queue = session.kind === 'admin' ? await readAdminTrainerReviewQueue(cookie) : session;

  const submittedAt = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  });

  return (
    <main id="main-content" className="mx-auto max-w-4xl space-y-6 px-5 py-9 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          prefetch={false}
          href="/"
          className="inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t('back')}
        </Link>
        {session.kind === 'admin' && <AdminSignOutButton />}
      </div>
      <h1 id="queue-title" tabIndex={-1} className="text-3xl font-bold tracking-tight">
        {t('title')}
      </h1>
      {queue.kind !== 'ready' ? (
        <AsyncFeedback state="error" message={t(queue.kind)} className="p-5">
          {queue.kind === 'unauthenticated' && <AdminSignInLink />}
          {queue.kind === 'unavailable' && (
            <AdminRetryForm action="/trainer-applications#queue-title" label={common('retry')} />
          )}
        </AsyncFeedback>
      ) : (
        <>
          <p className="font-semibold">
            {t(queue.atLimit ? 'atLeastPending' : 'pending', { count: queue.applications.length })}
          </p>
          {queue.applications.length === 0 ? (
            <AsyncFeedback state="empty" message={t('empty')} className="p-5" />
          ) : (
            <Card className="px-5 sm:px-6">
              <ul className="divide-y divide-border" aria-label={t('title')}>
                {queue.applications.map(({ id, userId, createdAt, applicantNote }) => (
                  <li key={id} className="space-y-2 py-4">
                    <p className="text-sm text-muted-foreground">
                      {t('applicantId', { id: userId })}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      <time dateTime={createdAt}>
                        {submittedAt.format(new Date(createdAt))} UTC
                      </time>
                    </p>
                    <p className="whitespace-pre-wrap break-words">
                      {applicantNote ?? t('noNote')}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </main>
  );
}
