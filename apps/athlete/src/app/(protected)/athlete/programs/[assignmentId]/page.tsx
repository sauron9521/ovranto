import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { z } from 'zod';
import { AthleteProgramDetails } from '@features/training-programs/athlete';
import { verifyServerCapability } from '@shared/api/server-session';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'OVRANTO', robots: { index: false, follow: false } };

export default async function AssignmentPage({
  params,
}: {
  params: Promise<{ assignmentId: string }>;
}) {
  const { assignmentId } = await params;
  const session = await verifyServerCapability((await headers()).get('cookie') ?? '', 'athlete');
  if (session.kind === 'unauthenticated') redirect('/login');
  if (session.kind === 'unavailable')
    return (
      <main role="alert" className="p-6">
        {(await getLocale()) === 'en'
          ? 'Session check unavailable. Try again later.'
          : 'Не вдалося перевірити сесію. Спробуйте пізніше.'}
      </main>
    );
  if (session.kind !== 'authenticated' || !z.string().uuid().safeParse(assignmentId).success)
    notFound();
  return (
    <AthleteProgramDetails
      key={session.user.id + ':' + assignmentId}
      athleteId={session.user.id}
      assignmentId={assignmentId}
    />
  );
}
