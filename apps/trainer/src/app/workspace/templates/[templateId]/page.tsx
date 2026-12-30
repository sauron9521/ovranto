import { Button } from '@ovranto/ui-web';
import type { Locale } from '@ovranto/i18n';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getLocale } from 'next-intl/server';
import Link from 'next/link';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerTemplateEditor } from '@/shared/api/trainer-template-editor';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateEditor } from '@/features/workout-templates';
import { canShareTemplate } from '@/shared/lib/template-share';
import { libraryHref } from '@/shared/lib/template-library';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Template | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export default async function TemplatePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale),
    cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { templateId } = await params;
  const result = await loadTrainerTemplateEditor(
    cookie,
    { id: templateId },
    undefined,
    fetch,
    access.accountId,
  );
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  if (result.kind !== 'ready' || !result.snapshot)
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
  const snapshot = result.snapshot;
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-semibold">{t.templateEditorTitle}</h1>
      {!snapshot.summary.archivedAt && (
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href={'/workspace/templates/' + snapshot.summary.id + '/manage'}>
            {t.templateLifecycle}
          </Link>
        </Button>
      )}
      {canShareTemplate(snapshot) && (
        <Button asChild size="touch" variant="outline">
          <Link prefetch={false} href={'/workspace/templates/' + snapshot.summary.id + '/share'}>
            {t.templateShare}
          </Link>
        </Button>
      )}
      <TemplateEditor
        key={snapshot.summary.id + snapshot.revision}
        trainerId={result.trainerId}
        initial={snapshot}
        folderId={snapshot.summary.folderId}
        backHref={libraryHref({
          folderId: snapshot.summary.folderId ?? undefined,
          folderStatus: 'active',
          folderPage: 1,
          status: snapshot.summary.archivedAt ? 'archived' : 'active',
          page: 1,
        })}
      />
    </section>
  );
}
