import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { verifyServerCapability } from '@shared/api/server-session';
import { Button } from '@shared/ui/button';
import { loadOwnLifecycle } from '@features/workouts/received-templates-server';
import { OwnTemplateLifecycle } from '@features/workouts/details';
export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.ownTemplates');
  return { title: t('manage') + ' | OVRANTO', robots: { index: false, follow: false } };
}
export default async function ManageTemplatePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const t = await getTranslations('web.ownTemplates'),
    common = await getTranslations('web.receivedTemplates'),
    cookie = (await headers()).get('cookie') ?? '';
  const session = await verifyServerCapability(cookie, 'athlete');
  if (session.kind === 'unauthenticated') redirect('/login');
  const { templateId } = await params;
  const result =
    session.kind === 'authenticated' ? await loadOwnLifecycle(cookie, templateId) : session;
  if (result.kind === 'unauthenticated') redirect('/login');
  if (session.kind !== 'authenticated' || result.kind !== 'ready')
    return (
      <main className="mx-auto max-w-4xl space-y-4 p-4">
        <p role="alert">{common(result.kind === 'forbidden' ? 'forbidden' : 'unavailable')}</p>
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workouts/my-templates">
            {t('back')}
          </Link>
        </Button>
      </main>
    );
  if (result.snapshot.template.archivedAt)
    redirect('/workouts/my-templates/' + result.snapshot.template.id);
  return (
    <OwnTemplateLifecycle
      key={session.user.id + templateId + result.snapshot.revision}
      snapshot={result.snapshot}
      folders={result.folders}
    />
  );
}
