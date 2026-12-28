import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { NotificationSettingsPanel } from '@features/notifications/settings';
import { WorkoutPreferencesSettings } from '@features/app-settings';
import { verifyServerSession } from '@shared/api/server-session';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.appSettings');
  return { title: `${t('title')} | OVRANTO`, robots: { index: false } };
}

export default async function AppSettingsPage() {
  const t = await getTranslations('web.profile');
  const privacy = await getTranslations('web.privacyCenter');
  const session = await verifyServerSession((await headers()).get('cookie') ?? '');
  if (session.kind === 'unauthenticated') redirect('/login');
  if (session.kind !== 'authenticated') {
    return (
      <main role="alert" className="mx-auto max-w-3xl px-6 py-16">
        {session.kind === 'forbidden' ? t('forbidden') : t('sessionUnavailable')}
      </main>
    );
  }
  return (
    <WorkoutPreferencesSettings key={session.user.id} accountId={session.user.id}>
      <section className="rounded-2xl border bg-card p-5 sm:p-6">
        {/* Use a document navigation so entry works before hydration and
            rechecks the current session rather than reusing a router payload. */}
        <a className="font-medium underline" href="/profile/settings/privacy">
          {privacy('title')}
        </a>
      </section>
      <NotificationSettingsPanel accountId={session.user.id} />
    </WorkoutPreferencesSettings>
  );
}
