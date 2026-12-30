import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { verifyTrainerAccess } from '@/shared/api/server-capability';
import { loadIssuedTemplateShares } from '@/shared/api/trainer-template-sharing';
import { parseTrainerClientsPage } from '@/shared/api/trainer-clients';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { WorkspaceAccessNotice } from '@/shared/ui/workspace-access-notice';
import { TemplateIssuedShares } from '@/features/workout-templates';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Issued template shares | OVRANTO Trainer',
  robots: { index: false, follow: false },
};
export default async function IssuedSharesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const t = getTrainerCopy((await getLocale()) as Locale),
    cookie = (await headers()).get('cookie') ?? '';
  const access = await verifyTrainerAccess(cookie);
  if (access.kind !== 'allowed') return <WorkspaceAccessNotice kind={access.kind} t={t} />;
  const page = parseTrainerClientsPage((await searchParams).page);
  const result = await loadIssuedTemplateShares(cookie, page, undefined, fetch, access.accountId);
  if (result.kind === 'unauthenticated' || result.kind === 'forbidden')
    return <WorkspaceAccessNotice kind={result.kind} t={t} />;
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-semibold">{t.templateIssuedShares}</h1>
      <Button asChild variant="outline" size="touch">
        <Link prefetch={false} href="/workspace/templates">
          {t.templateBack}
        </Link>
      </Button>
      {result.kind !== 'ready' ? (
        <p role="alert">{t.templateShareUnavailable}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t.templateCount}: {result.receipts.total}
          </p>
          <TemplateIssuedShares
            key={JSON.stringify([page, result.receipts.data])}
            trainerId={result.trainerId}
            initial={result.receipts.data}
          />
          <nav className="flex flex-wrap gap-2" aria-label={t.templateIssuedShares}>
            {page > 1 && (
              <Button asChild size="touch" variant="outline">
                <Link prefetch={false} href={'/workspace/templates/shares?page=' + (page - 1)}>
                  {t.previousPage}
                </Link>
              </Button>
            )}
            {page < result.receipts.totalPages && (
              <Button asChild size="touch" variant="outline">
                <Link prefetch={false} href={'/workspace/templates/shares?page=' + (page + 1)}>
                  {t.nextPage}
                </Link>
              </Button>
            )}
          </nav>
        </>
      )}
    </section>
  );
}
