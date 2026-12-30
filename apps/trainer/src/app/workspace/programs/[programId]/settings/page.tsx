import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { TrainerDraftSettingsForm } from '@/features/training-programs';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerDraftSettings } from '@/shared/api/trainer-draft-schedule';
import { loadTrainerProgram } from '@/shared/api/trainer-programs';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Draft settings | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function TrainerDraftSettingsPage({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale);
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
  if (program.status === 'ARCHIVED' || program.latest.status !== 'DRAFT') {
    return (
      <ScheduleNotice
        title={t.programSettingsReadOnly}
        href={detailHref}
        label={t.programDayBack}
      />
    );
  }

  const result = await loadTrainerDraftSettings(cookieHeader, programId, program.latest.id);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden') {
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  }
  if (result.kind !== 'ready') {
    return (
      <ScheduleNotice
        title={result.kind === 'read_only' ? t.programSettingsReadOnly : t.programDayUnavailable}
        href={detailHref}
        label={t.programDayBack}
      />
    );
  }
  return (
    <section className="max-w-2xl space-y-5">
      <Button asChild size="touch" variant="outline">
        <a href={detailHref}>{t.programDayBack}</a>
      </Button>
      <h1 className="text-3xl font-semibold">{t.programSettingsHeading}</h1>
      <TrainerDraftSettingsForm initial={result.value} />
    </section>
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
