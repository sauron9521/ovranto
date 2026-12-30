import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { TrainerProgramLifecycle } from '@/features/training-programs';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerProgram } from '@/shared/api/trainer-programs';
import { programAssignmentHref } from '@/shared/lib/program-assignment-path';
import { formatProgramTimestamp } from '@/shared/lib/program-display-metadata';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Program | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function TrainerProgramPage({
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
  const result = await loadTrainerProgram(
    cookieHeader,
    programId,
    undefined,
    fetch,
    access.accountId,
  );
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden') {
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  }

  const statuses = {
    DRAFT: t.programStatusDraft,
    PUBLISHED: t.programStatusPublished,
    ARCHIVED: t.programStatusArchived,
  };

  return (
    <section className="max-w-3xl space-y-5" aria-labelledby="program-detail-title">
      <Button asChild size="touch" variant="outline">
        <Link href="/workspace/programs" prefetch={false}>
          {t.programLibraryBack}
        </Link>
      </Button>
      {result.kind === 'ready' ? (
        <article className="space-y-4 rounded-xl border border-border bg-card p-5 sm:p-7">
          <div className="flex flex-wrap items-center gap-3">
            <h1 id="program-detail-title" className="min-w-0 text-3xl font-semibold break-words">
              {result.latest.title}
            </h1>
            <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
              {statuses[result.status]}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {t.programLatestVersion}: {result.latest.version} · {statuses[result.latest.status]}
          </p>
          <p className="break-words whitespace-pre-wrap">
            {result.latest.description || t.programLibraryNoDescription}
          </p>
          {result.latest.durationWeeks !== null && (
            <p className="text-sm text-muted-foreground">
              {t.programDurationWeeks}: {result.latest.durationWeeks}
            </p>
          )}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            {(
              [
                [t.programCreatedAt, result.createdAt],
                [t.programUpdatedAt, result.updatedAt],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd>
                  {value ? (
                    <time dateTime={value}>{formatProgramTimestamp(value, locale)}</time>
                  ) : (
                    t.programMetadataUnavailable
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <Button asChild size="touch" variant="outline">
            <a href={'/workspace/programs/' + encodeURIComponent(programId) + '/versions'}>
              {t.programHistoryHeading}
            </a>
          </Button>
          {result.latest.status === 'PUBLISHED' && (
            <Button asChild variant="outline" size="touch">
              <a
                href={
                  '/workspace/programs/' +
                  encodeURIComponent(programId) +
                  '/versions/' +
                  encodeURIComponent(result.latest.id)
                }
              >
                {t.programLatestSnapshot}
              </a>
            </Button>
          )}
          {result.status === 'ARCHIVED' && result.latest.status === 'DRAFT' && (
            <Button asChild variant="outline" size="touch">
              <a href={'/workspace/programs/' + encodeURIComponent(programId) + '/preview'}>
                {t.programArchivedDraftHeading}
              </a>
            </Button>
          )}
          {result.status === 'PUBLISHED' && result.latest.status === 'PUBLISHED' && (
            <Button asChild size="touch">
              <a href={programAssignmentHref(programId, result.latest.id)}>
                {t.programAssignChooseClient}
              </a>
            </Button>
          )}
          {result.status === 'PUBLISHED' && result.latest.status === 'PUBLISHED' && (
            <TrainerProgramLifecycle
              intent={{
                kind: 'next_draft',
                programId,
                versionId: result.latest.id,
                version: result.latest.version,
              }}
              t={t}
            />
          )}
          {result.status !== 'ARCHIVED' && result.latest.status === 'DRAFT' && (
            <div className="flex flex-wrap gap-3">
              <Button asChild size="touch">
                <a href={'/workspace/programs/' + encodeURIComponent(programId) + '/edit'}>
                  {t.programEditSchedule}
                </a>
              </Button>
              <Button asChild size="touch" variant="outline">
                <a href={'/workspace/programs/' + encodeURIComponent(programId) + '/settings'}>
                  {t.programSettingsHeading}
                </a>
              </Button>
              <Button asChild size="touch" variant="outline">
                <a href={'/workspace/programs/' + encodeURIComponent(programId) + '/preview'}>
                  {t.programPreviewHeading}
                </a>
              </Button>
            </div>
          )}
        </article>
      ) : (
        <div className="space-y-4">
          <h1 id="program-detail-title" className="text-3xl font-semibold">
            {result.kind === 'not_found' ? t.programDetailNotFound : t.programDetailUnavailable}
          </h1>
          {result.kind === 'unavailable' && (
            <Button asChild size="touch" variant="outline">
              <Link href={'/workspace/programs/' + encodeURIComponent(programId)} prefetch={false}>
                {t.retry}
              </Link>
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
