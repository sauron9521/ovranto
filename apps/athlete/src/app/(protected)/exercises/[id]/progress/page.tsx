import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ExerciseProgress } from '@features/exercises/details';
import { verifyServerCapability } from '@shared/api/server-session';

export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.exerciseProgress');
  return { title: t('title'), robots: { index: false } };
}
export default async function ExerciseProgressPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await verifyServerCapability((await headers()).get('cookie') ?? '', 'athlete');
  if (session.kind === 'unauthenticated') redirect('/login');
  if (session.kind !== 'authenticated') {
    const t = await getTranslations('web.exerciseProgress');
    return (
      <main role="alert" className="mx-auto max-w-3xl p-6">
        {session.kind === 'forbidden' ? t('forbidden') : t('unavailable')}
      </main>
    );
  }
  const { id } = await params;
  return (
    <ExerciseProgress
      key={JSON.stringify([session.user.id, id])}
      accountId={session.user.id}
      exerciseId={id}
    />
  );
}
