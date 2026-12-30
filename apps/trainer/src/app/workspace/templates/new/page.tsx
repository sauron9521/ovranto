import type { Locale } from '@ovranto/i18n';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getLocale } from 'next-intl/server';
import Link from 'next/link';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerTemplateEditor } from '@/shared/api/trainer-template-editor';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateEditor } from '@/features/workout-templates';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'New template | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export default async function NewTemplatePage({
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
    return <p role="alert">{t.templateContentNotFound}</p>;
  const result = await loadTrainerTemplateEditor(
    cookie,
    { folderId: folderId ?? null },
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
          {result.kind === 'not_found' ? t.templateContentNotFound : t.templateLibraryUnavailable}
        </p>
        <Link href="/workspace/templates" prefetch={false}>
          {t.templateBack}
        </Link>
      </section>
    );
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-semibold">{t.templateNew}</h1>
      <p>{result.folder?.name ?? t.templateRoot}</p>
      <TemplateEditor
        key={result.folder?.id ?? 'root'}
        trainerId={result.trainerId}
        initial={null}
        folderId={result.folder?.id ?? null}
        backHref={'/workspace/templates' + (result.folder ? '?folderId=' + result.folder.id : '')}
      />
    </section>
  );
}
