'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';

import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import {
  exerciseProgressOptions,
  previousSetsOptions,
  ProgressError,
  type ProgressRange,
} from '../api/exercise-progress-query';

const ranges = ['7d', '30d', '90d'] as const;

export function ExerciseProgress({
  accountId,
  exerciseId,
}: {
  accountId: string;
  exerciseId: string;
}) {
  const t = useTranslations('web.exerciseProgress');
  const locale = useLocale();
  const [range, setRange] = useState<ProgressRange>('30d');
  const [expanded, setExpanded] = useState(false);
  const [showSets, setShowSets] = useState(false);
  const history = useQuery(exerciseProgressOptions(accountId, exerciseId, range));
  const previous = useQuery({ ...previousSetsOptions(accountId, exerciseId), enabled: showSets });
  const authFailure = useAuthFailure();
  const denied = [history.error, previous.error].find(
    (error) => error instanceof ProgressError && (error.status === 401 || error.status === 403),
  );
  useEffect(() => {
    if (denied instanceof ProgressError) authFailure(denied);
  }, [denied, authFailure]);

  if (denied)
    return denied instanceof ProgressError && denied.status === 401 ? null : (
      <main role="alert" className="p-6">
        {t('forbidden')}
      </main>
    );

  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const kg = (value: number | null) =>
    value === null ? '—' : t('kg', { value: number.format(value) });
  const data = history.isSuccess && !history.isFetching ? history.data : null;
  const days = data?.daily ?? [];
  const best = data?.bestWeightKg ?? null;
  const weighted = days.flatMap((day) => (day.bestWeightKg === null ? [] : [day.bestWeightKg]));
  const change = weighted.length > 1 ? Number((weighted[0] - weighted[1]).toFixed(2)) : null;
  const errorText = (error: unknown) =>
    error instanceof ProgressError && error.status === 429 ? t('rate') : t('error');

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 [overflow-wrap:anywhere] sm:px-6">
      <Link
        href="/exercises"
        className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
      >
        ← {t('catalog')}
      </Link>
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        {data?.name && <p className="text-lg font-medium">{data.name}</p>}
      </header>
      <div role="group" aria-label={t('period')} className="flex flex-wrap gap-2">
        {ranges.map((value) => (
          <Button
            key={value}
            type="button"
            size="touch"
            variant={value === range ? 'default' : 'outline'}
            aria-pressed={value === range}
            onClick={() => {
              setRange(value);
              setExpanded(false);
            }}
          >
            {t(value)}
          </Button>
        ))}
      </div>
      {history.isFetching || history.isPending ? (
        <p role="status">{t('loading')}</p>
      ) : history.isError ? (
        <div role="alert" className="space-y-3">
          <p>{errorText(history.error)}</p>
          <Button size="touch" variant="outline" onClick={() => void history.refetch()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        data &&
        (days.length === 0 ? (
          <p role="status" className="rounded-xl border p-5">
            {t('empty')}
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                [t('best'), kg(best)],
                [t('workouts'), number.format(data.workoutCount)],
                [t('sets'), number.format(data.completedSets)],
                [t('volume'), kg(data.strengthVolumeKg)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border bg-card p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <section
              aria-labelledby="daily-title"
              className="space-y-3 rounded-xl border bg-card p-4"
            >
              <h2 id="daily-title" className="text-lg font-semibold">
                {t('daily')}
              </h2>
              <p className="text-sm text-muted-foreground">{t('hint')}</p>
              {change !== null && (
                <p className="font-medium">
                  {t('change', { delta: (change > 0 ? '+' : '') + kg(change) })}
                </p>
              )}
              {best === null && <p>{t('noWeight')}</p>}
              <ol className="divide-y">
                {days.slice(0, expanded ? days.length : 7).map((day) => (
                  <li key={day.date} className="space-y-2 py-3">
                    <div className="flex flex-wrap justify-between gap-2">
                      <time dateTime={day.date}>{date.format(new Date(day.date))}</time>
                      <strong className="tabular-nums">{kg(day.bestWeightKg)}</strong>
                    </div>
                    {day.bestWeightKg !== null && best !== null && best > 0 && (
                      <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: (100 * day.bestWeightKg) / best + '%' }}
                        />
                      </div>
                    )}
                    <p className="text-sm text-muted-foreground">
                      {t('dayStats', {
                        sets: day.completedSets,
                        reps: day.strengthReps,
                        volume: kg(day.strengthVolumeKg),
                      })}
                    </p>
                  </li>
                ))}
              </ol>
              {days.length > 7 && (
                <Button
                  variant="outline"
                  size="touch"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? t('less') : t('more')}
                </Button>
              )}
            </section>
          </>
        ))
      )}
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2>
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-semibold"
            aria-expanded={showSets}
            onClick={() => setShowSets(!showSets)}
          >
            {t('last')}
            <span aria-hidden="true">{showSets ? '−' : '+'}</span>
          </button>
        </h2>
        {showSets &&
          (previous.isFetching || previous.isPending ? (
            <p role="status">{t('loading')}</p>
          ) : previous.isError ? (
            <div role="alert" className="space-y-3">
              <p>{errorText(previous.error)}</p>
              <Button variant="outline" size="touch" onClick={() => void previous.refetch()}>
                {t('retry')}
              </Button>
            </div>
          ) : previous.data.workoutCompletedAt && previous.data.sets.length ? (
            <>
              <p>{date.format(new Date(previous.data.workoutCompletedAt))} UTC</p>
              <ol className="divide-y">
                {previous.data.sets.map((set) => (
                  <li key={set.setNumber} className="flex flex-wrap justify-between gap-2 py-3">
                    <span>
                      #{set.setNumber} · {t(set.setType)}
                    </span>
                    <strong className="tabular-nums">
                      {kg(set.actualWeightKg)} · {t('reps', { value: set.actualReps ?? '—' })}
                    </strong>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p role="status">{t('noSets')}</p>
          ))}
      </section>
    </main>
  );
}
