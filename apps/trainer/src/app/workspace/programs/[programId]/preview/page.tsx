import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { TrainerDraftPreview } from '@/features/training-programs';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import {
  loadTrainerDraftPreview,
  loadTrainerReviewedPreview,
} from '@/shared/api/trainer-draft-schedule';
import { loadTrainerProgram } from '@/shared/api/trainer-programs';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Draft preview | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function TrainerDraftPreviewPage({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const locale = (await getLocale()) as Locale;
  const t = getTrainerCopy(locale);
  const cookieHeader = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookieHeader);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;

  const { programId } = await params;
  const program = await loadTrainerProgram(
    cookieHeader,
    programId,
    undefined,
    fetch,
    access.accountId,
  );
  if (program.kind === 'unauthenticated' || program.kind === 'forbidden') {
    return <WorkspaceAccessNotice kind={program.kind} t={t} />;
  }
  if (program.kind !== 'ready') {
    return (
      <ScheduleNotice
        title={program.kind === 'not_found' ? t.programDetailNotFound : t.programDetailUnavailable}
        href="/workspace/programs"
        label={t.programLibraryBack}
      />
    );
  }
  const detailHref = '/workspace/programs/' + encodeURIComponent(programId);
  if (program.latest.status !== 'DRAFT') {
    return (
      <ScheduleNotice title={t.programPreviewReadOnly} href={detailHref} label={t.programDayBack} />
    );
  }

  const archived = program.status === 'ARCHIVED';
  const result = archived
    ? await loadTrainerDraftPreview(cookieHeader, programId, program.latest.id).then((result) =>
        result.kind === 'ready'
          ? { kind: 'ready' as const, value: { preview: result.value, revision: null } }
          : result,
      )
    : await loadTrainerReviewedPreview(cookieHeader, programId, program.latest.id);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden') {
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  }
  if (result.kind !== 'ready') {
    return (
      <ScheduleNotice
        title={result.kind === 'read_only' ? t.programPreviewReadOnly : t.programDayUnavailable}
        href={detailHref}
        label={t.programDayBack}
      />
    );
  }
  return (
    <TrainerDraftPreview
      locale={locale}
      preview={result.value.preview}
      revision={result.value.revision}
      t={t}
      archived={program.status === 'ARCHIVED'}
      allowPublish={program.status !== 'ARCHIVED'}
    />
  );
}

function ScheduleNotice({ title, href, label }: { title: string; href: string; label: string }) {
  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-semibold">{title}</h1>
      <Button asChild variant="outline" size="touch">
        <Link href={href} prefetch={false}>
          {label}
        </Link>
      </Button>
    </section>
  );
}
