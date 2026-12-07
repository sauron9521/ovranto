'use client';

import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useRef, useState, useEffect } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import type { TemplateSummary } from '@/shared/lib/template-library';
import {
  moveTemplateOrder,
  writeTemplateOrder,
  type OrderResult,
} from '../lib/write-template-lifecycle';

export function TemplateOrderManager({
  initial,
  folderId,
  backHref,
}: {
  initial: TemplateSummary[];
  folderId: string | null;
  backHref: string;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [base, setBase] = useState(initial);
  const [ids, setIds] = useState(() => initial.map((row) => row.id));
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<OrderResult | null>(null);
  const lock = useRef(false);
  const dirty = ids.some((id, i) => id !== base[i]?.id);
  const blocked =
    pending || (result !== null && result.kind !== 'saved' && result.kind !== 'invalid');
  const accessLost =
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found';
  const messages = {
    invalid: t.templateLifecycleInvalid,
    conflict: t.templateLifecycleConflict,
    uncertain: t.templateContentUncertain,
    rate_limited: t.templateFolderRateLimited,
    unauthenticated: t.signInRequired,
    forbidden: t.trainerAccessDenied,
    not_found: t.templateContentNotFound,
  };
  useEffect(() => {
    if (!dirty || accessLost) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, accessLost]);
  function move(index: number, delta: -1 | 1) {
    if (blocked || lock.current) return;
    const next = moveTemplateOrder(ids, index, delta);
    if (next) {
      setIds(next);
      setResult(null);
    }
  }
  async function save() {
    if (blocked || lock.current || !dirty || !window.confirm(t.templateOrderWarning)) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await writeTemplateOrder(folderId, base, ids);
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'saved') {
      setBase(outcome.rows);
      setIds(outcome.rows.map((row) => row.id));
      lock.current = false;
    } else if (outcome.kind === 'invalid') lock.current = false;
  }
  if (accessLost)
    return (
      <section className="space-y-3">
        <p role="alert">{messages[result.kind]}</p>
        <Button asChild variant="outline">
          <Link href="/workspace/templates" prefetch={false}>
            {t.templateBack}
          </Link>
        </Button>
      </section>
    );
  return (
    <section className="space-y-4">
      <Button asChild size="touch" variant="outline">
        <Link
          prefetch={false}
          href={backHref}
          onClick={(event) => {
            if (dirty && !window.confirm(t.programDayLeave)) event.preventDefault();
          }}
        >
          {t.templateBack}
        </Link>
      </Button>
      <p className="text-sm text-muted-foreground">{t.templateOrderHint}</p>
      {ids.length === 0 ? (
        <p>{t.templateListEmpty}</p>
      ) : (
        <ol className="space-y-2">
          {ids.map((id, index) => {
            const row = base.find((item) => item.id === id)!;
            return (
              <li
                key={id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
              >
                <span className="min-w-0 break-words">
                  {index + 1}. {row.title}
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="touch"
                    variant="outline"
                    disabled={blocked || index === 0}
                    aria-label={t.templateMoveUp + ': ' + row.title}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    type="button"
                    size="touch"
                    variant="outline"
                    disabled={blocked || index === ids.length - 1}
                    aria-label={t.templateMoveDown + ': ' + row.title}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <p className="text-sm text-muted-foreground">{dirty ? t.templateDirty : t.templateClean}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="touch" disabled={blocked || !dirty} onClick={() => void save()}>
          {pending ? t.templateSaving : t.templateOrderSave}
        </Button>
        <Button
          variant="outline"
          size="touch"
          disabled={blocked || !dirty}
          onClick={() => {
            setIds(base.map((row) => row.id));
            setResult(null);
          }}
        >
          {t.templateOrderReset}
        </Button>
      </div>
      {result?.kind === 'saved' && <p role="status">{t.templateOrderSaved}</p>}
      {result && result.kind !== 'saved' && <p role="alert">{messages[result.kind]}</p>}
      {result && result.kind !== 'saved' && result.kind !== 'invalid' && (
        <Button size="touch" variant="outline" onClick={() => window.location.reload()}>
          {t.templateLifecycleReload}
        </Button>
      )}
    </section>
  );
}
