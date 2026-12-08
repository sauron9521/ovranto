import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { verifyServerCapability } from '@shared/api/server-session';
import { Button } from '@shared/ui/button';
import { loadOwnLibrary, parseOwnQuery } from '@features/workouts/received-templates-server';
import { OwnTemplateLibrary } from '@features/workouts/details';

export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.ownTemplates');
  return { title: t('title') + ' | OVRANTO', robots: { index: false, follow: false } };
}
export default async function OwnTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('web.ownTemplates'),
    common = await getTranslations('web.receivedTemplates'),
    cookie = (await headers()).get('cookie') ?? '';
  const session = await verifyServerCapability(cookie, 'athlete');
  if (session.kind === 'unauthenticated') redirect('/login');
  const query = parseOwnQuery(await searchParams);
  const result =
    session.kind === 'authenticated'
      ? query
        ? await loadOwnLibrary(cookie, query)
        : { kind: 'not_found' as const }
      : session;
  if (result.kind === 'unauthenticated') redirect('/login');
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workouts">
            {common('back')}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workouts/templates">
            {common('title')}
          </Link>
        </Button>
      </div>
      <h1 className="text-3xl font-semibold">{t('title')}</h1>
      {result.kind === 'ready' && query ? (
        <>
          <p className="text-muted-foreground">{t('description')}</p>
          <OwnTemplateLibrary
            key={JSON.stringify([
              session.kind === 'authenticated' ? session.user.id : null,
              query,
              result,
            ])}
            query={query}
            library={result}
          />
        </>
      ) : (
        <p role="alert">{common(result.kind === 'forbidden' ? 'forbidden' : 'unavailable')}</p>
      )}
    </main>
  );
}
