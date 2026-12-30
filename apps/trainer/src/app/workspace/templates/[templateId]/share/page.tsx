import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTemplateShareChoice } from '@/shared/api/trainer-template-sharing';
import { parseTrainerClientsPage } from '@/shared/api/trainer-clients';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateShareGrant } from '@/features/workout-templates';
import { previousTemplatePage } from '@/shared/lib/template-library';
import { setNumberFields } from '@/shared/lib/program-draft-set';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Share template | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export default async function ShareTemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ templateId: string }>;
  searchParams: Promise<{ page?: string | string[]; relationId?: string | string[] }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale),
    cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { templateId } = await params,
    { page: rawPage, relationId } = await searchParams,
    page = parseTrainerClientsPage(rawPage);
  const result = await loadTemplateShareChoice(
    cookie,
    templateId,
    page,
    relationId,
    undefined,
    fetch,
    access.accountId,
  );
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  if (result.kind !== 'ready')
    return (
      <section className="space-y-3">
        <p role="alert">
          {result.kind === 'ineligible' ? t.templateShareIneligible : t.templateShareUnavailable}
        </p>
        <Link prefetch={false} href="/workspace/templates">
          {t.templateBack}
        </Link>
      </section>
    );
  const { snapshot, clients, selection } = result;
  const path = '/workspace/templates/' + snapshot.summary.id + '/share';
  const fields = {
    plannedReps: t.programSetReps,
    plannedWeightKg: t.programSetWeight,
    plannedDurationSeconds: t.programSetDuration,
    plannedDistanceMeters: t.programSetDistance,
    restSeconds: t.programSetRest,
    targetRpe: 'RPE',
    targetRir: 'RIR',
  };
  const types = {
    WARMUP: t.programSetWarmup,
    WORKING: t.programSetWorking,
    DROP_SET: t.programSetDrop,
    AMRAP: 'AMRAP',
  };
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-semibold">{t.templateShare}</h1>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href={'/workspace/templates/' + snapshot.summary.id}>
            {t.templateLifecycleBack}
          </Link>
        </Button>
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href="/workspace/templates/shares">
            {t.templateIssuedShares}
          </Link>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t.templateShareReview}</p>
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-xl font-semibold break-words">{snapshot.draft.title}</h2>
          <p className="text-xs break-all text-muted-foreground">
            {t.templateShareRevision}: {snapshot.revision}
          </p>
          {snapshot.draft.notes && (
            <p className="whitespace-pre-wrap break-words">{snapshot.draft.notes}</p>
          )}
          <ol className="space-y-3">
            {snapshot.draft.exercises.map((ex) => (
              <li key={ex.key} className="space-y-2 rounded-lg border p-3">
                <h3 className="font-medium break-words">{ex.name}</h3>
                {ex.notes && <p className="whitespace-pre-wrap break-words text-sm">{ex.notes}</p>}
                <ol className="space-y-2 text-sm">
                  {ex.sets.map((set, i) => (
                    <li key={set.key} className="break-words">
                      <p>
                        {t.programSetSingle} {i + 1} · {types[set.fields.setType]}
                      </p>
                      <p className="text-muted-foreground">
                        {setNumberFields
                          .filter((field) => set.fields[field] !== '')
                          .map((field) => fields[field] + ': ' + set.fields[field])
                          .join(' · ')}
                      </p>
                      {set.fields.notes && (
                        <p className="whitespace-pre-wrap">{set.fields.notes}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        </section>
        <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-xl font-semibold">{t.templateShareClients}</h2>
          {clients.data.length === 0 ? (
            <p>{clients.total > 0 ? t.clientsPageEmpty : t.templateShareNoClients}</p>
          ) : (
            <ul className="space-y-2">
              {clients.data.map((client) => (
                <li
                  key={client.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <span className="min-w-0 break-all">{client.email}</span>
                  <Button
                    asChild
                    variant={selection?.id === client.id ? 'default' : 'outline'}
                    size="touch"
                  >
                    <Link
                      prefetch={false}
                      aria-current={selection?.id === client.id ? 'page' : undefined}
                      href={path + '?page=' + page + '&relationId=' + client.id}
                    >
                      {t.templateShareChoose}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {(page > 1 || page < clients.totalPages) && (
            <nav className="flex flex-wrap gap-2" aria-label={t.templateShareClients}>
              {page > 1 && (
                <Button asChild size="touch" variant="outline">
                  <Link
                    prefetch={false}
                    href={path + '?page=' + previousTemplatePage(page, clients.totalPages)}
                  >
                    {t.previousPage}
                  </Link>
                </Button>
              )}
              {page < clients.totalPages && (
                <Button asChild size="touch" variant="outline">
                  <Link prefetch={false} href={path + '?page=' + (page + 1)}>
                    {t.nextPage}
                  </Link>
                </Button>
              )}
            </nav>
          )}
          {result.selectionUnavailable && <p role="alert">{t.templateShareSelectionUnavailable}</p>}
          {selection && (
            <TemplateShareGrant
              key={snapshot.revision + selection.id}
              snapshot={snapshot}
              trainerId={result.trainerId}
              client={selection}
            />
          )}
        </section>
      </div>
    </section>
  );
}
