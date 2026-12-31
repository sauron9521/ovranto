import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { verifyServerCapability } from '@shared/api/server-session';
import { Button } from '@shared/ui/button';
import { loadReceivedShares, receivedPage } from '@features/workouts/received-templates-server';

export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.receivedTemplates');
  return { title: t('title') + ' | OVRANTO', robots: { index: false, follow: false } };
}
export default async function ReceivedTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const t = await getTranslations('web.receivedTemplates'),
    locale = await getLocale(),
    cookie = (await headers()).get('cookie') ?? '';
  const session = await verifyServerCapability(cookie, 'athlete');
  if (session.kind === 'unauthenticated') redirect('/login');
  const page = receivedPage((await searchParams).page);
  const result =
    session.kind === 'authenticated'
      ? await loadReceivedShares(cookie, session.user.id, page)
      : session;
  if (result.kind === 'unauthenticated') redirect('/login');
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6">
      <Button asChild variant="outline">
        <Link prefetch={false} href="/workouts">
          {t('back')}
        </Link>
      </Button>
      <h1 className="text-3xl font-semibold">{t('title')}</h1>
      {result.kind !== 'ready' ? (
        <p role="alert">{t(result.kind === 'forbidden' ? 'forbidden' : 'unavailable')}</p>
      ) : (
        <>
          <p className="text-muted-foreground">{t('description')}</p>
          <p className="text-sm text-muted-foreground">{t('statusHint')}</p>
          {result.data.length === 0 ? (
            <p>{t(page > Math.max(1, result.totalPages) ? 'pageEmpty' : 'empty')}</p>
          ) : (
            <ul className="space-y-3">
              {result.data.map((row) => (
                <li key={row.id} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
                  <h2 className="font-medium">{t(row.revokedAt ? 'revoked' : 'notRevoked')}</h2>
                  <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-muted-foreground">{t('trainerId')}</dt>
                      <dd className="break-all">{row.trainerId}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{t('templateId')}</dt>
                      <dd className="break-all">{row.templateId}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{t('grantedAt')}</dt>
                      <dd>
                        <time dateTime={row.grantedAt}>
                          {new Intl.DateTimeFormat(locale, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                            timeZone: 'UTC',
                          }).format(new Date(row.grantedAt))}{' '}
                          UTC
                        </time>
                      </dd>
                    </div>
                  </dl>
                  {!row.revokedAt && (
                    <Button asChild>
                      <Link prefetch={false} href={'/workouts/templates/' + row.id}>
                        {t('open')}
                      </Link>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
            {page > 1 && (
              <Button asChild variant="outline">
                <Link
                  prefetch={false}
                  href={
                    '/workouts/templates?page=' + Math.max(1, Math.min(page - 1, result.totalPages))
                  }
                >
                  {t('previous')}
                </Link>
              </Button>
            )}
            {page < result.totalPages && (
              <Button asChild variant="outline">
                <Link prefetch={false} href={'/workouts/templates?page=' + (page + 1)}>
                  {t('next')}
                </Link>
              </Button>
            )}
          </nav>
        </>
      )}
    </main>
  );
}
