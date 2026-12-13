'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import { measurementSummaryOptions, MeasurementError } from '../api/measurements';
import { limits, metrics } from '../lib/measurements';
import { MeasurementChart } from './measurement-chart';

export function MeasurementSummary({ accountId }: { accountId: string }) {
  const t = useTranslations('web.measurements');
  const locale = useLocale();
  const authFailure = useAuthFailure();
  const query = useQuery(measurementSummaryOptions(accountId));
  const error = query.error instanceof MeasurementError ? query.error : null;

  useEffect(() => {
    if (error?.status === 401) authFailure(error);
  }, [authFailure, error]);

  if (error?.status === 401 || error?.changed || error?.status === 403) return null;

  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const { data } = query;
  return (
    <section
      aria-labelledby="dashboard-measurements"
      className="space-y-3 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="dashboard-measurements" className="text-xl font-semibold tracking-tight">
          {t('title')}
        </h2>
        <Button asChild variant="outline" size="touch">
          <Link href="/profile/measurements" prefetch={false}>
            {t('openJournal')}
          </Link>
        </Button>
      </div>
      {query.isPending || query.isFetching ? (
        <p role="status">{t('loading')}</p>
      ) : query.isError || !data ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm">{error?.status === 429 ? t('rate') : t('loadError')}</p>
          <Button size="touch" variant="outline" onClick={() => void query.refetch()}>
            {t('retrySummary')}
          </Button>
        </div>
      ) : !data.recent.length && !data.trend.latest ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
            <h3 className="font-semibold">
              {t('chart', { metric: t('weightKg'), period: t('30d') })}
            </h3>
            {data.trend.latest ? (
              <MeasurementChart trend={data.trend} />
            ) : (
              <p className="text-sm text-muted-foreground">{t('noWeight')}</p>
            )}
          </div>
          <div className="min-w-0 rounded-xl border bg-card p-4">
            <h3 className="font-semibold">{t('recent')}</h3>
            <ol className="divide-y text-sm">
              {data.recent.map((entry) => (
                <li key={entry.id} className="space-y-2 py-3">
                  <time dateTime={entry.measuredAt} className="text-muted-foreground">
                    {date.format(new Date(entry.measuredAt))}
                  </time>
                  <dl className="flex flex-wrap gap-x-4 gap-y-2">
                    {metrics.map((metric) => {
                      const value = entry[metric];
                      if (value === null) return null;
                      return (
                        <div key={metric}>
                          <dt className="text-xs text-muted-foreground">{t(metric)}</dt>
                          <dd className="font-semibold tabular-nums">
                            {number.format(value)} {t(limits[metric][2])}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
