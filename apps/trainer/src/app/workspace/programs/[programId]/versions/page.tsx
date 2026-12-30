import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerProgram } from '@/shared/api/trainer-programs';
import { loadTrainerVersionHistory } from '@/shared/api/trainer-program-versions';
import { parseVersionCursor } from '@/shared/api/trainer-program-selector';
import { programAssignmentHref } from '@/shared/lib/program-assignment-path';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Version history | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function VersionHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ programId: string }>;
  searchParams: Promise<{ beforeVersion?: string | string[] }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale);
  const cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { programId } = await params;
  const program = await loadTrainerProgram(cookie, programId, undefined, fetch, access.accountId);
  if (program.kind === 'unauthenticated' || program.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={program.kind} t={t} />;
  if (program.kind !== 'ready')
    return (
      <section className="space-y-4">
        <h1>
          {program.kind === 'not_found' ? t.programDetailNotFound : t.programDetailUnavailable}
        </h1>
        <Link href="/workspace/programs" prefetch={false}>
          {t.programLibraryBack}
        </Link>
      </section>
    );
  const beforeVersion = parseVersionCursor((await searchParams).beforeVersion);
  const result = await loadTrainerVersionHistory(cookie, programId, beforeVersion);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  const detail = '/workspace/programs/' + encodeURIComponent(programId);
  const history = detail + '/versions';
  return (
    <section className="max-w-3xl space-y-4" aria-labelledby="history-title">
      <Button asChild variant="outline" size="touch">
        <a href={detail}>{t.programDayBack}</a>
      </Button>
      <h1 id="history-title" className="text-3xl font-semibold">
        {t.programHistoryHeading}
      </h1>
      {result.kind !== 'ready' ? (
        <p>{result.kind === 'not_found' ? t.programDetailNotFound : t.programDetailUnavailable}</p>
      ) : (
        <>
          {program.latest.status === 'DRAFT' && (
            <p className="rounded-lg border p-4">
              {program.status === 'ARCHIVED'
                ? t.programArchivedDraftHeading
                : t.programHistoryCurrentDraft}
              : {t.clientAssignmentVersion} {program.latest.version} ·{' '}
              <a className="underline" href={detail + '/preview'}>
                {program.status === 'ARCHIVED'
                  ? t.programArchivedDraftOpen
                  : t.programPreviewHeading}
              </a>
            </p>
          )}
          <p className="text-sm text-muted-foreground">{t.programHistoryImmutable}</p>
          {result.versions.length === 0 ? (
            <p>{t.programHistoryEmpty}</p>
          ) : (
            <ul className="space-y-3" aria-label={t.programHistoryHeading}>
              {result.versions.map((version) => (
                <li key={version.id} className="rounded-lg border bg-card p-4 space-y-2">
                  <h2 className="font-semibold break-words">
                    {t.clientAssignmentVersion} {version.version} · {version.title}
                  </h2>
                  <p className="text-sm">
                    {t.programStatusPublished} · {t.programHistoryPublishedAt}:{' '}
                    <time dateTime={version.publishedAt!}>
                      {new Date(version.publishedAt!).toISOString().slice(0, 16).replace('T', ' ')}
                    </time>
                  </p>
                  <Button asChild variant="outline" size="touch">
                    <a href={history + '/' + encodeURIComponent(version.id)}>
                      {t.programHistoryOpen} {version.version}
                    </a>
                  </Button>
                  {program.status === 'PUBLISHED' && (
                    <Button asChild size="touch" variant="outline">
                      <a href={programAssignmentHref(programId, version.id)}>
                        {t.programAssignChooseClient} · {t.clientAssignmentVersion}{' '}
                        {version.version}
                      </a>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <nav className="flex flex-wrap gap-2" aria-label={t.programHistoryHeading}>
            {beforeVersion !== undefined && (
              <Button asChild variant="outline" size="touch">
                <a href={history}>{t.programHistoryNewest}</a>
              </Button>
            )}
            {result.nextBeforeVersion !== null && (
              <Button asChild variant="outline" size="touch">
                <a href={history + '?beforeVersion=' + result.nextBeforeVersion}>
                  {t.programHistoryOlder}
                </a>
              </Button>
            )}
          </nav>
        </>
      )}
    </section>
  );
}
