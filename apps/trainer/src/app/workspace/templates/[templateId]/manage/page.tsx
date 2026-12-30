import type { Locale } from '@ovranto/i18n';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadTrainerTemplateLifecycle } from '@/shared/api/trainer-template-lifecycle';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateLifecycle } from '@/features/workout-templates';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Manage template | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export default async function ManageTemplatePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale),
    cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const { templateId } = await params;
  const result = await loadTrainerTemplateLifecycle(
    cookie,
    templateId,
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
      <h1 className="text-3xl font-semibold">{t.templateLifecycle}</h1>
      <TemplateLifecycle
        key={result.snapshot.summary.id + result.snapshot.revision}
        snapshot={result.snapshot}
        folders={result.folders}
      />
    </section>
  );
}
