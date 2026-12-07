'use client';

import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useRef, useState } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import type { TemplateSnapshot } from '@/shared/lib/template-editor';
import {
  canShareTemplate,
  type ShareClient,
  type TemplateShare,
} from '@/shared/lib/template-share';
import { formatProgramTimestamp } from '@/shared/lib/program-display-metadata';
import {
  grantTemplateShare,
  revokeTemplateShare,
  type ShareWriteResult,
} from '../lib/write-template-share';

const historyHref = '/workspace/templates/shares';
function failureMessage(
  t: ReturnType<typeof getTrainerCopy>,
  kind: Exclude<ShareWriteResult['kind'], 'saved'>,
) {
  return {
    invalid: t.templateShareInvalid,
    conflict: t.templateShareConflict,
    uncertain: t.templateShareUncertain,
    rate_limited: t.templateFolderRateLimited,
    unauthenticated: t.signInRequired,
    forbidden: t.trainerAccessDenied,
    not_found: t.templateShareUnavailable,
  }[kind];
}
function lost(result: ShareWriteResult | null) {
  return (
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found'
  );
}
export function TemplateShareGrant({
  snapshot,
  trainerId,
  client,
}: {
  snapshot: TemplateSnapshot;
  trainerId: string;
  client: ShareClient;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ShareWriteResult | null>(null);
  const lock = useRef(false);
  async function grant() {
    if (
      lock.current ||
      pending ||
      result ||
      !canShareTemplate(snapshot) ||
      !window.confirm(t.templateShareConfirm + ' ' + client.email)
    )
      return;
    lock.current = true;
    setPending(true);
    const outcome = await grantTemplateShare(
      trainerId,
      snapshot.summary.id,
      snapshot.revision,
      client,
    );
    setResult(outcome);
    setPending(false);
  }
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      {!lost(result) && (
        <>
          <h2 className="font-semibold break-all">{client.email}</h2>
          <Button
            type="button"
            size="touch"
            disabled={pending || !!result || !canShareTemplate(snapshot)}
            onClick={() => void grant()}
          >
            {pending ? t.templateSaving : t.templateShare}
          </Button>
        </>
      )}
      {result && (
        <p role={result.kind === 'saved' ? 'status' : 'alert'}>
          {result.kind === 'saved' ? t.templateShareGranted : failureMessage(t, result.kind)}
        </p>
      )}
      {result && (
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href={historyHref}>
            {t.templateIssuedShares}
          </Link>
        </Button>
      )}
    </section>
  );
}
export function TemplateIssuedShares({
  initial,
  trainerId,
}: {
  initial: TemplateShare[];
  trainerId: string;
}) {
  const locale = useLocale() as Locale,
    t = getTrainerCopy(locale);
  const [rows, setRows] = useState(initial);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ShareWriteResult | null>(null);
  const lock = useRef(false);
  const blocked = pending || (result !== null && result.kind !== 'saved');
  async function revoke(row: TemplateShare) {
    if (
      lock.current ||
      blocked ||
      row.revokedAt !== null ||
      !window.confirm(t.templateShareRevokeConfirm)
    )
      return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await revokeTemplateShare(trainerId, row);
    if (outcome.kind === 'saved') {
      setRows((current) => current.map((item) => (item.id === row.id ? outcome.receipt : item)));
      lock.current = false;
    }
    setResult(outcome);
    setPending(false);
  }
  if (lost(result))
    return (
      <p role="alert">
        {failureMessage(t, result!.kind as 'unauthenticated' | 'forbidden' | 'not_found')}
      </p>
    );
  return (
    <section className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.templateShareStatusHint}</p>
      {rows.length === 0 ? (
        <p>{t.templateShareEmpty}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
              <h2 className="font-semibold">
                {row.revokedAt ? t.templateShareClosed : t.templateShareOpen}
              </h2>
              <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
                {[
                  [t.templateShareId, row.id],
                  [t.templateShareTemplateId, row.templateId],
                  [t.templateShareAthleteId, row.athleteId],
                  [t.templateShareRelationshipId, row.relationshipId],
                  [t.templateShareRevision, row.revision],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="break-all">{value}</dd>
                  </div>
                ))}
                <div>
                  <dt className="text-muted-foreground">{t.templateShareGrantedAt}</dt>
                  <dd>
                    <time dateTime={row.grantedAt}>
                      {formatProgramTimestamp(row.grantedAt, locale)}
                    </time>
                  </dd>
                </div>
                {row.revokedAt && (
                  <div>
                    <dt className="text-muted-foreground">{t.templateShareRevokedAt}</dt>
                    <dd>
                      <time dateTime={row.revokedAt}>
                        {formatProgramTimestamp(row.revokedAt, locale)}
                      </time>
                    </dd>
                  </div>
                )}
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="touch">
                  <Link prefetch={false} href={'/workspace/templates/' + row.templateId}>
                    {t.templateShareViewTemplate}
                  </Link>
                </Button>
                <Button asChild variant="outline" size="touch">
                  <Link prefetch={false} href={'/workspace/clients/' + row.relationshipId}>
                    {t.templateShareViewClient}
                  </Link>
                </Button>
                {row.revokedAt === null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={blocked}
                    onClick={() => void revoke(row)}
                  >
                    {t.templateShareRevoke}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {pending && <p role="status">{t.templateSaving}</p>}
      {result && (
        <p role={result.kind === 'saved' ? 'status' : 'alert'}>
          {result.kind === 'saved' ? t.templateShareRevoked : failureMessage(t, result.kind)}
        </p>
      )}
      {blocked && !pending && (
        <Button
          type="button"
          size="touch"
          variant="outline"
          onClick={() => window.location.reload()}
        >
          {t.templateLifecycleReload}
        </Button>
      )}
    </section>
  );
}
