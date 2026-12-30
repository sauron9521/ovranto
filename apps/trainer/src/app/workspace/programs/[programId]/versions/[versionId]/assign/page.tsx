import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { TrainerAssignVersionButton } from '@/features/training-programs';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { parseTrainerClientsPage } from '@/shared/api/trainer-clients';
import { loadProgramAssignmentChoice } from '@/shared/api/trainer-program-assignment';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { programAssignmentHref } from '@/shared/lib/program-assignment-path';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';

export const metadata: Metadata = {
  title: 'Assign program | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function AssignProgramPage({
  params,
  searchParams,
}: {
  params: Promise<{ programId: string; versionId: string }>;
  searchParams: Promise<{ page?: string | string[]; relationId?: string | string[] }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale);
  const cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { programId, versionId } = await params;
  const query = await searchParams;
  const page = parseTrainerClientsPage(query.page);
  const result = await loadProgramAssignmentChoice(
    cookie,
    programId,
    versionId,
    page,
    query.relationId,
    undefined,
    fetch,
    access.accountId,
  );
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  if (result.kind !== 'ready')
    return (
      <section className="max-w-2xl space-y-4">
        <h1 className="text-3xl font-semibold">
          {result.kind === 'ineligible'
            ? t.programAssignIneligible
            : result.kind === 'not_found'
              ? t.programAssignNotFound
              : t.programAssignUnavailable}
        </h1>
        <Button asChild size="touch" variant="outline">
          <Link href="/workspace/programs" prefetch={false}>
            {t.programLibraryBack}
          </Link>
        </Button>
        {result.kind === 'unavailable' && (
          <Button asChild size="touch" variant="outline">
            <a href={programAssignmentHref(programId, versionId, page)}>{t.retry}</a>
          </Button>
        )}
      </section>
    );
  const { version, clients, selection } = result;
  const versionHref =
    '/workspace/programs/' +
    encodeURIComponent(version.programId) +
    '/versions/' +
    encodeURIComponent(version.id);
  return (
    <section className="max-w-3xl space-y-5" aria-labelledby="assign-program-title">
      <Button asChild variant="outline" size="touch">
        <a href={versionHref}>{t.programAssignBackVersion}</a>
      </Button>
      <h1 id="assign-program-title" className="text-3xl font-semibold">
        {t.programAssignChooseClient}
      </h1>
      <div className="rounded-xl border bg-card p-4 space-y-2">
        <p className="font-semibold break-words">
          {version.title} · {t.clientAssignmentVersion} {version.version}
        </p>
        <p className="text-sm text-muted-foreground">{t.programAssignVersionHint}</p>
      </div>
      <section aria-labelledby="assign-clients-title" className="space-y-3">
        <h2 id="assign-clients-title" className="text-xl font-semibold">
          {t.programAssignActiveClients}
        </h2>
        {clients.clients.length === 0 ? (
          <p>{clients.total === 0 ? t.clientsEmpty : t.programAssignClientPageEmpty}</p>
        ) : (
          <ul className="divide-y rounded-xl border px-4" aria-label={t.programAssignActiveClients}>
            {clients.clients.map((client) => (
              <li
                key={client.id}
                className="flex flex-wrap justify-between gap-3 items-center py-3"
              >
                <span className="break-all">{client.email}</span>
                <Button asChild size="touch" variant="outline">
                  <a
                    href={programAssignmentHref(version.programId, version.id, page, client.id)}
                    aria-current={selection?.id === client.id ? 'true' : undefined}
                  >
                    {t.programAssignSelectClient}
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        )}
        {(page > 1 || page < clients.totalPages) && (
          <nav
            aria-label={t.programAssignClientPages}
            className="flex flex-wrap items-center gap-3"
          >
            <span className="text-sm">
              {t.pageLabel} {page}
              {page <= clients.totalPages ? ` / ${clients.totalPages}` : null}
            </span>
            {page > 1 && (
              <Button asChild size="touch" variant="outline">
                <a
                  href={programAssignmentHref(
                    programId,
                    versionId,
                    Math.max(1, Math.min(page - 1, clients.totalPages)),
                  )}
                >
                  {t.previousPage}
                </a>
              </Button>
            )}
            {page < clients.totalPages && (
              <Button asChild size="touch" variant="outline">
                <a href={programAssignmentHref(programId, versionId, page + 1)}>{t.nextPage}</a>
              </Button>
            )}
          </nav>
        )}
      </section>
      {result.selectionUnavailable && <p role="status">{t.programAssignClientUnavailable}</p>}
      {selection && (
        <section
          aria-labelledby="assign-confirm-title"
          className="rounded-xl border bg-card p-4 space-y-2"
        >
          <h2 id="assign-confirm-title" className="text-xl font-semibold">
            {t.programAssignConfirmHeading}
          </h2>
          <p className="break-all">
            {t.programAssignSelectedClient}: {selection.email}
          </p>
          <TrainerAssignVersionButton
            key={version.id + ':' + selection.id}
            relationId={selection.id}
            programId={version.programId}
            versionId={version.id}
            versionTitle={version.title}
            versionNumber={version.version}
            clientPath={'/workspace/clients/' + encodeURIComponent(selection.id)}
          />
        </section>
      )}
    </section>
  );
}
