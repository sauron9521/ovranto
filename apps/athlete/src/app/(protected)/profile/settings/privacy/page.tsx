import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { PrivacyCenter } from '@features/app-settings';
import {
  readDeletionStatusAction,
  requestDeletionStatus,
  submitDeletionRequestAction,
} from '@features/app-settings/server';
import { verifyServerSession } from '@shared/api/server-session';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.privacyCenter');
  return { title: `${t('title')} | OVRANTO`, robots: { index: false } };
}

export default async function PrivacyCenterPage() {
  const t = await getTranslations('web.profile');
  const cookie = (await headers()).get('cookie') ?? '';
  const session = await verifyServerSession(cookie);
  if (session.kind === 'unauthenticated') redirect('/login');
  if (session.kind !== 'authenticated') {
    return (
      <main role="alert" className="mx-auto max-w-3xl px-6 py-16">
        {session.kind === 'forbidden' ? t('forbidden') : t('sessionUnavailable')}
      </main>
    );
  }
  const initialStatus = await requestDeletionStatus(cookie, session.user.id, { kind: 'read' });
  return (
    <PrivacyCenter
      key={session.user.id}
      accountId={session.user.id}
      initialStatus={initialStatus}
      refreshAction={readDeletionStatusAction}
      submitAction={submitDeletionRequestAction}
    />
  );
}
