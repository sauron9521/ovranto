'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import {
  historyOptions,
  measurementKey,
  MeasurementError,
  trendOptions,
  writeMeasurement,
  type MeasurementAction,
} from '../api/measurements';
import { metrics, limits, type Measurement, type Metric, type Range } from '../lib/measurements';
import { MeasurementForm } from './measurement-form';
import { MeasurementExport } from './measurement-export';
import { MeasurementChart } from './measurement-chart';

type Editor = { kind: 'create' } | { kind: 'edit' | 'delete'; entry: Measurement };
const periods = ['7d', '30d', '90d'] as const;

export function Measurements({ accountId }: { accountId: string }) {
  const t = useTranslations('web.measurements');
  const locale = useLocale();
  const client = useQueryClient();
  const authFailure = useAuthFailure();
  const [metric, setMetric] = useState<Metric>('weightKg');
  const [range, setRange] = useState<Range>('90d');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [exportDenied, setExportDenied] = useState<MeasurementError | null>(null);
  const live = useRef(false);
  const locked = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (editor) {
      const title = document.getElementById(
        editor.kind === 'delete' ? 'delete-question' : 'measurement-form-title',
      );
      title?.focus({ preventScroll: true });
      title?.scrollIntoView({ block: 'start' });
    }
  }, [editor]);
  const history = useQuery(historyOptions(accountId, page));
  const trend = useQuery(trendOptions(accountId, metric, range));
  const mutation = useMutation({
    mutationFn: (action: MeasurementAction) =>
      writeMeasurement(accountId, action, () => live.current),
    retry: false,
    networkMode: 'always',
    gcTime: 0,
  });
  const denied = [history.error, trend.error, mutation.error, exportDenied].find(
    (e) => e instanceof MeasurementError && (e.changed || e.status === 401 || e.status === 403),
  );
  useEffect(() => {
    if (denied instanceof MeasurementError) authFailure(denied);
  }, [authFailure, denied]);

  function edit(next: Editor | null) {
    mutation.reset();
    setEditor(next);
  }

  async function save(action: MeasurementAction) {
    if (locked.current || !live.current) return;
    locked.current = true;
    try {
      await mutation.mutateAsync(action);
      if (!live.current) return;
      if (action.kind === 'create') setPage(1);
      if (action.kind === 'delete' && history.data?.data.length === 1 && page > 1)
        setPage(page - 1);
      setEditor(null);
    } catch {
      // A lost response may have committed. Keep the draft and reconcile via reads only.
    } finally {
      locked.current = false;
      if (live.current) void client.invalidateQueries({ queryKey: measurementKey(accountId) });
    }
  }

  if (denied instanceof MeasurementError) {
    if (denied.status === 401) return null;
    return (
      <main className="p-6">
        <p role="alert">{denied.changed ? t('changed') : t('denied')}</p>
      </main>
    );
  }
  function failure(error: unknown) {
    if (error instanceof MeasurementError) {
      if (error.status === 429) return t('rate');
      if (error.status === 400) return t('invalidRequest');
      if (error.status === 404) return t('missing');
    }
    return t('loadError');
  }
  const busy = mutation.isPending;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const rows = history.data;
  const stalePage = !!rows && page > Math.max(1, rows.meta.totalPages);
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 [overflow-wrap:anywhere] sm:px-6">
      <Link
        href="/profile"
        className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
      >
        ← {t('back')}
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold sm:text-3xl">{t('title')}</h1>
        {!editor && (
          <Button size="touch" onClick={() => edit({ kind: 'create' })}>
            {t('add')}
          </Button>
        )}
      </header>
      {editor &&
        (editor.kind === 'delete' ? (
          <section className="space-y-3 rounded-lg border p-4" aria-labelledby="delete-question">
            <h2 id="delete-question" tabIndex={-1} className="scroll-mt-24 font-semibold">
              {t('confirm', { date: date.format(new Date(editor.entry.measuredAt)) })}
            </h2>
            <div className="flex flex-wrap gap-2">
              <Button
                size="touch"
                variant="destructive"
                disabled={busy}
                onClick={() => void save({ kind: 'delete', id: editor.entry.id })}
              >
                {t('remove')}
              </Button>
              <Button size="touch" variant="outline" disabled={busy} onClick={() => edit(null)}>
                {t('cancel')}
              </Button>
            </div>
          </section>
        ) : (
          <MeasurementForm
            entry={editor.kind === 'edit' ? editor.entry : undefined}
            busy={busy}
            save={save}
            cancel={() => edit(null)}
          />
        ))}
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {mutation.error instanceof MeasurementError &&
          [400, 404, 429].includes(mutation.error.status ?? 0)
            ? failure(mutation.error)
            : t('writeError')}
        </p>
      )}
      {mutation.isSuccess && (
        <p role="status">{mutation.variables.kind === 'delete' ? t('removed') : t('saved')}</p>
      )}
      <section aria-label={t('trend')} className="space-y-4 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex flex-wrap items-center gap-2 font-semibold">
            {t('trend')}
            <select
              value={metric}
              onChange={(event) => setMetric(event.target.value as Metric)}
              className="h-11 max-w-full rounded-lg border bg-background px-2"
            >
              {metrics.map((key) => (
                <option key={key} value={key}>
                  {t(key)}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label={t('period')} className="flex flex-wrap gap-1">
            {periods.map((item) => (
              <Button
                size="touch"
                className="px-3"
                variant={item === range ? 'default' : 'outline'}
                key={item}
                aria-pressed={item === range}
                onClick={() => setRange(item)}
              >
                {t(item)}
              </Button>
            ))}
          </div>
        </div>
        {trend.isPending || trend.isFetching ? (
          <p role="status">{t('loading')}</p>
        ) : trend.isError ? (
          <div role="alert">
            <p>{failure(trend.error)}</p>
            <Button size="touch" variant="outline" onClick={() => void trend.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <MeasurementChart key={metric + range} trend={trend.data} />
        )}
      </section>
      <section aria-labelledby="history-heading" className="space-y-3">
        <h2 id="history-heading" className="text-xl font-semibold">
          {t('history')}
        </h2>
        {!editor && !history.isError && !!rows?.meta.total && (
          <MeasurementExport owner={accountId} onDenied={setExportDenied} />
        )}
        {history.isPending || history.isFetching ? (
          <p role="status">{t('loading')}</p>
        ) : history.isError ? (
          <div role="alert">
            <p>{failure(history.error)}</p>
            <Button size="touch" variant="outline" onClick={() => void history.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          rows && (
            <>
              {!rows.data.length && <p>{t(stalePage ? 'pageEmpty' : 'empty')}</p>}
              {rows.data.map((entry) => (
                <article key={entry.id} className="space-y-3 rounded-xl border bg-card p-4">
                  <h3 className="font-semibold">
                    <time dateTime={entry.measuredAt}>
                      {date.format(new Date(entry.measuredAt))}
                    </time>
                  </h3>
                  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {metrics.map(
                      (key) =>
                        entry[key] !== null && (
                          <div key={key}>
                            <dt className="text-sm text-muted-foreground">{t(key)}</dt>
                            <dd className="font-medium tabular-nums">
                              {number.format(entry[key])} {t(limits[key][2])}
                            </dd>
                          </div>
                        ),
                    )}
                  </dl>
                  {entry.notes && <p className="whitespace-pre-wrap text-sm">{entry.notes}</p>}
                  {!editor && (
                    <div className="flex flex-wrap gap-2">
                      {(['edit', 'delete'] as const).map((kind) => (
                        <Button
                          key={kind}
                          size="touch"
                          variant="outline"
                          onClick={() => edit({ kind, entry })}
                        >
                          {t(kind)}
                          <span className="sr-only">{date.format(new Date(entry.measuredAt))}</span>
                        </Button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
              {(rows.meta.totalPages > 1 || page > 1) && (
                <nav
                  className="flex flex-wrap items-center justify-between gap-2"
                  aria-label={t('pages')}
                >
                  <Button
                    size="touch"
                    variant="outline"
                    disabled={page === 1 || !!editor}
                    onClick={() => setPage(Math.max(1, Math.min(page - 1, rows.meta.totalPages)))}
                  >
                    {t('previous')}
                  </Button>
                  {!stalePage && (
                    <span>
                      {page} / {rows.meta.totalPages}
                    </span>
                  )}
                  <Button
                    size="touch"
                    variant="outline"
                    disabled={page >= rows.meta.totalPages || !!editor}
                    onClick={() => setPage(page + 1)}
                  >
                    {t('next')}
                  </Button>
                </nav>
              )}
            </>
          )
        )}
      </section>
    </main>
  );
}
