import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { TrainerDraftPreview } from '@/features/training-programs';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerProgram } from '@/shared/api/trainer-programs';
import { loadTrainerPublishedVersion } from '@/shared/api/trainer-program-versions';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Published version | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function PublishedVersionPage({
  params,
}: {
  params: Promise<{ programId: string; versionId: string }>;
}) {
  const locale = (await getLocale()) as Locale;
  const t = getTrainerCopy(locale);
  const cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { programId, versionId } = await params;
  const program = await loadTrainerProgram(cookie, programId, undefined, fetch, access.accountId);
  if (program.kind === 'unauthenticated' || program.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={program.kind} t={t} />;
  if (program.kind !== 'ready')
    return (
      <section>
        <h1>
          {program.kind === 'not_found' ? t.programDetailNotFound : t.programDetailUnavailable}
        </h1>
      </section>
    );
  const result = await loadTrainerPublishedVersion(cookie, programId, versionId);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  if (result.kind !== 'ready')
    return (
      <section className="space-y-4">
        <h1>
          {result.kind === 'not_found' ? t.programDetailNotFound : t.programDetailUnavailable}
        </h1>
        <Button asChild variant="outline" size="touch">
          <Link href="/workspace/programs" prefetch={false}>
            {t.programLibraryBack}
          </Link>
        </Button>
      </section>
    );
  return (
    <TrainerDraftPreview
      locale={locale}
      preview={result.preview}
      t={t}
      published
      allowAssign={program.status === 'PUBLISHED'}
    />
  );
}
