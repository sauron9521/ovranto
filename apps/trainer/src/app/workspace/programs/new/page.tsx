import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { TrainerCreateDraftForm } from '@/features/training-programs';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'New draft | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function TrainerNewDraftPage() {
  const t = getTrainerCopy((await getLocale()) as Locale);
  const access = await verifyTrainerAccess((await headers()).get('cookie') ?? '');
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;

  return (
    <section className="max-w-2xl space-y-5" aria-labelledby="new-draft-title">
      <Button asChild size="touch" variant="outline">
        <Link href="/workspace/programs" prefetch={false}>
          {t.programLibraryBack}
        </Link>
      </Button>
      <h1 id="new-draft-title" className="text-3xl font-semibold">
        {t.programDraftTitle}
      </h1>
      <TrainerCreateDraftForm />
    </section>
  );
}
