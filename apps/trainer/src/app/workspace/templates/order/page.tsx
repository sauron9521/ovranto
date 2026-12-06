import type { Locale } from '@ovranto/i18n';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerTemplateLibrary } from '@/shared/api/trainer-template-library';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { libraryHref, type LibraryQuery } from '@/shared/lib/template-library';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateOrderManager } from '@/features/workout-templates';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Template order | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export default async function TemplateOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ folderId?: string | string[] }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale),
    cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { folderId } = await searchParams;
  if (folderId !== undefined && !isProgramUuid(folderId))
    return <p role="alert">{t.templateFolderNotFound}</p>;
  const query: LibraryQuery = {
    folderId,
    folderStatus: 'active',
    folderPage: 1,
    status: 'active',
    page: 1,
  };
  const result = await loadTrainerTemplateLibrary(cookie, query, undefined, fetch, true);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  if (result.kind !== 'ready')
    return (
      <section className="space-y-3">
        <p role="alert">
          {result.kind === 'not_found' ? t.templateFolderNotFound : t.templateLibraryUnavailable}
        </p>
        <Link href="/workspace/templates" prefetch={false}>
          {t.templateBack}
        </Link>
      </section>
    );
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-semibold">{t.templateOrder}</h1>
      <p>{result.folder?.name ?? t.templateRoot}</p>
      <TemplateOrderManager
        key={JSON.stringify([folderId, result.templates.data])}
        initial={result.templates.data}
        folderId={result.folder?.id ?? null}
        backHref={libraryHref(query)}
      />
    </section>
  );
}
