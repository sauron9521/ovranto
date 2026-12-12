import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { Measurements } from '@features/profile';
import { verifyServerSession } from '@shared/api/server-session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.measurements');
  return { title: `${t('title')} | OVRANTO`, robots: { index: false } };
}
export const dynamic = 'force-dynamic';

export default async function MeasurementsPage() {
  const t = await getTranslations('web.profile');
  const cookieHeader = (await headers()).get('cookie') ?? '';
  const session = await verifyServerSession(cookieHeader);
  if (session.kind === 'unauthenticated') redirect('/login');
  if (session.kind === 'forbidden') {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-semibold">{t('forbidden')}</h1>
      </main>
    );
  }
  if (session.kind === 'unavailable') {
    return (
      <main role="alert" className="mx-auto max-w-3xl px-6 py-16">
        {t('sessionUnavailable')}
      </main>
    );
  }
  return <Measurements key={session.user.id} accountId={session.user.id} />;
}
