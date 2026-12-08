import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { verifyServerCapability } from '@shared/api/server-session';
import { Button } from '@shared/ui/button';
import { loadReceivedTemplate } from '@features/workouts/received-templates-server';
import { ReceivedTemplateReview } from '@features/workouts/details';

export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.receivedTemplates');
  return { title: t('title') + ' | OVRANTO', robots: { index: false, follow: false } };
}
export default async function ReceivedTemplatePage({
  params,
}: {
  params: Promise<{ shareId: string }>;
}) {
  const t = await getTranslations('web.receivedTemplates'),
    cookie = (await headers()).get('cookie') ?? '';
  const session = await verifyServerCapability(cookie, 'athlete');
  if (session.kind === 'unauthenticated') redirect('/login');
  const { shareId } = await params;
  const result =
    session.kind === 'authenticated' ? await loadReceivedTemplate(cookie, shareId) : session;
  if (result.kind === 'unauthenticated') redirect('/login');
  if (session.kind !== 'authenticated' || result.kind !== 'ready')
    return (
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
        <p role="alert">{t(result.kind === 'forbidden' ? 'forbidden' : 'unavailable')}</p>
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workouts/templates">
            {t('backToTemplates')}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workouts">
            {t('back')}
          </Link>
        </Button>
      </main>
    );
  return (
    <ReceivedTemplateReview
      key={session.user.id + shareId + result.content.revision}
      actorId={session.user.id}
      content={result.content}
    />
  );
}
