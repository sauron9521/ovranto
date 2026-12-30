import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { verifyTrainerAccess } from '@/shared/api/server-capability';
import {
  loadTrainerPrograms,
  parseTrainerProgramsQuery,
  trainerProgramsHref,
} from '@/shared/api/trainer-programs';
import { formatProgramTimestamp } from '@/shared/lib/program-display-metadata';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Programs | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

type SearchParams = { page?: string | string[]; status?: string | string[] };

export default async function TrainerProgramsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const locale = (await getLocale()) as Locale;
  const t = getTrainerCopy(locale);
  const cookieHeader = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookieHeader);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;

  const query = await searchParams;
  const { page, status } = parseTrainerProgramsQuery(query.page, query.status);
  const result = await loadTrainerPrograms(
    cookieHeader,
    { page, status },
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
    <section aria-labelledby="program-library-title" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 id="program-library-title" className="text-3xl font-semibold">
          {t.programLibraryTitle}
        </h1>
        <Button asChild size="touch">
          <Link href="/workspace/programs/new" prefetch={false}>
            {t.programDraftTitle}
          </Link>
        </Button>
      </div>

      <form action="/workspace/programs" className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-2 text-sm font-medium">
          <label htmlFor="program-library-status">{t.programLibraryFilter}</label>
          <select
            key={status ?? 'all'}
            id="program-library-status"
            name="status"
            defaultValue={status ?? ''}
            className="min-h-11 rounded-lg border border-input bg-background px-3"
          >
            <option value="">{t.programLibraryAll}</option>
            <option value="DRAFT">{statuses.DRAFT}</option>
            <option value="PUBLISHED">{statuses.PUBLISHED}</option>
            <option value="ARCHIVED">{statuses.ARCHIVED}</option>
          </select>
        </div>
        <Button size="touch" variant="outline" type="submit">
          {t.programLibraryApply}
        </Button>
      </form>

      {result.kind === 'unavailable' ? (
        <div role="alert" className="space-y-3 rounded-xl border border-border bg-card p-5">
          <p>{t.programsUnavailable}</p>
          <Button asChild size="touch" variant="outline">
            <Link href={trainerProgramsHref(page, status)} prefetch={false}>
              {t.retry}
            </Link>
          </Button>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t.programsTotal}: {result.total}
          </p>
          {result.programs.length ? (
            <ul
              aria-label={t.programLibraryTitle}
              className="divide-y divide-border rounded-xl border border-border bg-card"
            >
              {result.programs.map((program) => (
                <li
                  key={program.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-2"
                >
                  <div className="min-w-0">
                    <Link
                      href={'/workspace/programs/' + encodeURIComponent(program.id)}
                      prefetch={false}
                      className="min-w-0 py-2 font-medium break-words text-primary underline-offset-4 hover:underline"
                    >
                      {program.title}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {t.programUpdatedAt}:{' '}
                      {program.updatedAt ? (
                        <time dateTime={program.updatedAt}>
                          {formatProgramTimestamp(program.updatedAt, locale)}
                        </time>
                      ) : (
                        t.programMetadataUnavailable
                      )}
                    </p>
                  </div>
                  <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
                    {statuses[program.status]}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-5 text-muted-foreground">
              {result.total
                ? t.programChoicePageEmpty
                : status
                  ? t.programLibraryFilteredEmpty
                  : t.programsEmpty}
            </p>
          )}
          {page > 1 || page < result.totalPages ? (
            <nav
              aria-label={t.programLibraryPagination}
              className="flex flex-wrap items-center gap-3"
            >
              {page > 1 && (
                <Button asChild size="touch" variant="outline">
                  <Link
                    href={trainerProgramsHref(
                      Math.max(1, Math.min(page - 1, result.totalPages)),
                      status,
                    )}
                    prefetch={false}
                  >
                    {t.previousPage}
                  </Link>
                </Button>
              )}
              <span className="text-sm text-muted-foreground">
                {t.pageLabel} {page}
              </span>
              {page < result.totalPages && (
                <Button asChild size="touch" variant="outline">
                  <Link href={trainerProgramsHref(page + 1, status)} prefetch={false}>
                    {t.nextPage}
                  </Link>
                </Button>
              )}
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}
