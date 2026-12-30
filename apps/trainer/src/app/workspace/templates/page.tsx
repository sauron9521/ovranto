import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerTemplateLibrary } from '@/shared/api/trainer-template-library';
import { getTrainerCopy } from '@/shared/i18n/copy';
import {
  libraryHref,
  parseLibraryQuery,
  previousTemplatePage,
} from '@/shared/lib/template-library';
import { formatProgramTimestamp } from '@/shared/lib/program-display-metadata';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateFolderManager } from '@/features/workout-templates';

export const metadata: Metadata = {
  title: 'Templates | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function TrainerTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = (await getLocale()) as Locale,
    t = getTrainerCopy(locale);
  const cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const query = parseLibraryQuery(await searchParams);
  const result = await loadTrainerTemplateLibrary(cookie, query);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  if (result.kind !== 'ready')
    return (
      <section className="space-y-4">
        <h1 className="text-3xl font-semibold">{t.templateLibraryTitle}</h1>
        <p role="alert">
          {result.kind === 'not_found' ? t.templateFolderNotFound : t.templateLibraryUnavailable}
        </p>
        <Button asChild size="touch" variant="outline">
          <Link
            prefetch={false}
            href={result.kind === 'not_found' ? '/workspace/templates' : libraryHref(query)}
          >
            {t.templateReload}
          </Link>
        </Button>
      </section>
    );
  return (
    <section className="space-y-5" aria-labelledby="template-library-title">
      <div className="space-y-2">
        <h1 id="template-library-title" className="text-3xl font-semibold">
          {t.templateLibraryTitle}
        </h1>
        <p className="text-muted-foreground">{t.templateLibraryDescription}</p>
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href="/workspace/templates/shares">
            {t.templateIssuedShares}
          </Link>
        </Button>
      </div>
      <div className="grid min-w-0 gap-5 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <TemplateFolderManager
          key={JSON.stringify([query, result.folders.data])}
          folders={result.folders.data}
          query={query}
          selectedId={result.folder?.id ?? null}
          total={result.folders.total}
          totalPages={result.folders.totalPages}
        />
        <section className="min-w-0 space-y-4" aria-labelledby="template-list-title">
          <div>
            <p className="text-sm text-muted-foreground">{t.templateSelected}</p>
            <h2 id="template-list-title" className="text-xl font-semibold break-words">
              {result.folder?.name ?? t.templateRoot}
            </h2>
            {result.folder?.archivedAt && (
              <p className="text-sm text-muted-foreground">{t.templateArchived}</p>
            )}
          </div>
          <nav aria-label={t.templates} className="flex flex-wrap gap-2">
            {(['active', 'archived'] as const).map((status) => (
              <Button
                key={status}
                asChild
                size="touch"
                variant={query.status === status ? 'default' : 'outline'}
              >
                <Link
                  prefetch={false}
                  aria-current={query.status === status ? 'page' : undefined}
                  href={libraryHref({ ...query, status, page: 1 })}
                >
                  {status === 'active' ? t.templateActive : t.templateArchived}
                </Link>
              </Button>
            ))}
          </nav>
          {query.status === 'active' && !result.folder?.archivedAt && (
            <Button asChild size="touch">
              <Link
                prefetch={false}
                href={
                  '/workspace/templates/new' +
                  (result.folder ? '?folderId=' + result.folder.id : '')
                }
              >
                {t.templateNew}
              </Link>
            </Button>
          )}
          <p className="text-sm text-muted-foreground">
            {t.templateCount}: {result.templates.total}
          </p>
          {query.status === 'active' &&
            !result.folder?.archivedAt &&
            result.templates.total > 1 && (
              <Button asChild size="touch" variant="outline">
                <Link
                  prefetch={false}
                  href={
                    '/workspace/templates/order' +
                    (result.folder ? '?folderId=' + result.folder.id : '')
                  }
                >
                  {t.templateOrder}
                </Link>
              </Button>
            )}
          {result.templates.data.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {result.templates.data.map((template) => (
                <li key={template.id} className="min-w-0 space-y-2 p-4">
                  <h3 className="font-semibold break-words">
                    <Link
                      prefetch={false}
                      href={'/workspace/templates/' + template.id}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {template.title}
                    </Link>
                  </h3>
                  {template.notes && (
                    <p className="text-sm whitespace-pre-wrap break-words">{template.notes}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {t.programUpdatedAt}:{' '}
                    <time dateTime={template.updatedAt}>
                      {formatProgramTimestamp(template.updatedAt, locale)}
                    </time>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-5 text-muted-foreground">
              {result.templates.total > 0 ? t.templatePageEmpty : t.templateListEmpty}
            </p>
          )}
          {(query.page > 1 || query.page < result.templates.totalPages) && (
            <nav aria-label={t.programLibraryPagination} className="flex flex-wrap gap-3">
              {query.page > 1 && (
                <Button asChild variant="outline" size="touch">
                  <Link
                    prefetch={false}
                    href={libraryHref({
                      ...query,
                      page: previousTemplatePage(query.page, result.templates.totalPages),
                    })}
                  >
                    {t.previousPage}
                  </Link>
                </Button>
              )}
              <span className="self-center text-sm">
                {t.pageLabel} {query.page}
              </span>
              {query.page < result.templates.totalPages && (
                <Button asChild variant="outline" size="touch">
                  <Link prefetch={false} href={libraryHref({ ...query, page: query.page + 1 })}>
                    {t.nextPage}
                  </Link>
                </Button>
              )}
            </nav>
          )}
        </section>
      </div>
    </section>
  );
}
