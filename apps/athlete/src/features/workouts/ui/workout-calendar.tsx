'use client';

import { useEffect, useMemo, useState } from 'react';
import { workoutCalendarStatus, type WorkoutCalendarStatus } from '@ovranto/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';

import {
  calendarMonthCells,
  calendarMonthStart,
  monthOf,
  localCalendarDayKey,
  groupByCalendarDay,
  shiftCalendarMonth,
  type CalendarMonth,
} from '@ovranto/datetime';
import { getWorkoutListErrorKey } from '../lib/workouts-list';
import { workoutCalendarQueryOptions, CalendarRequestError } from '../api/workout-calendar-query';
import { Button } from '@shared/ui/button';

const weekdayKeys = [
  'weekdayMon',
  'weekdayTue',
  'weekdayWed',
  'weekdayThu',
  'weekdayFri',
  'weekdaySat',
  'weekdaySun',
] as const;
const statusKeys = {
  PLANNED: 'statusPlanned',
  IN_PROGRESS: 'statusInProgress',
  COMPLETED: 'statusCompleted',
  CANCELLED: 'statusCancelled',
  MISSED: 'statusMissed',
  COMPLETED_LATE: 'statusCompletedLate',
} as const satisfies Record<WorkoutCalendarStatus, string>;

export function WorkoutCalendar() {
  const t = useTranslations('web.workoutCalendar');
  const listT = useTranslations('web.workoutList');
  const locale = useLocale() === 'en' ? 'en' : 'uk';
  const router = useRouter();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState<CalendarMonth>(() => monthOf(new Date()));
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setNow(new Date().toISOString());
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const query = useQuery(workoutCalendarQueryOptions(month));
  const unauthenticated = query.error instanceof CalendarRequestError && query.error.status === 401;

  useEffect(() => {
    if (unauthenticated) {
      queryClient.clear();
      router.replace('/login');
    }
  }, [unauthenticated, queryClient, router]);

  const days = useMemo(
    () => groupByCalendarDay(query.data ?? [], (workout) => workout.scheduledAt),
    [query.data],
  );
  const cells = useMemo(() => calendarMonthCells(month), [month]);
  const heading = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'uk-UA', {
    month: 'long',
    year: 'numeric',
  }).format(calendarMonthStart(month));

  const today = new Date(now);
  const todayKey = localCalendarDayKey(today);
  const currentMonth = monthOf(today);
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'full' });
  const timeLabel = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  const thisMonth = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(0, 'month');

  if (unauthenticated) return null;
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 sm:py-10">
      <Link
        href="/workouts"
        className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline"
      >
        ← {t('back')}
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto">
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
            <Button
              type="button"
              variant="outline"
              size="touch"
              className="w-11 shrink-0 px-0"
              onClick={() => setMonth((value) => shiftCalendarMonth(value, -1))}
              aria-label={t('previous')}
            >
              ←
            </Button>
            <span
              aria-live="polite"
              className="min-w-0 text-center [overflow-wrap:anywhere] sm:min-w-36 font-medium capitalize"
            >
              {heading}
            </span>
            <Button
              type="button"
              variant="outline"
              size="touch"
              className="w-11 shrink-0 px-0"
              onClick={() => setMonth((value) => shiftCalendarMonth(value, 1))}
              aria-label={t('next')}
            >
              →
            </Button>
          </div>
          <Button
            type="button"
            size="touch"
            variant="outline"
            className="capitalize"
            disabled={currentMonth.year === month.year && currentMonth.month === month.month}
            onClick={() => setMonth(monthOf(new Date()))}
          >
            {thisMonth}
          </Button>
        </div>
      </header>
      {query.isPending ? <p role="status">{t('loading')}</p> : null}
      {query.isError ? (
        <div role="alert" className="space-y-2 rounded-xl border p-4">
          <p>
            {query.error instanceof CalendarRequestError
              ? query.error.reason === 'tooMany'
                ? t('errorTooMany')
                : query.error.reason === 'incomplete'
                  ? t('errorIncomplete')
                  : listT(getWorkoutListErrorKey(query.error.status))
              : listT('errorDefault')}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t('retry')}
          </Button>
        </div>
      ) : null}
      {!query.isError && query.data && (
        <div
          className="grid grid-cols-1 gap-3 lg:grid-cols-7 lg:gap-2"
          role="group"
          aria-label={`${t('title')}: ${heading}`}
        >
          {weekdayKeys.map((key) => (
            <div
              key={key}
              aria-hidden="true"
              className="hidden lg:block p-2 text-center text-xs font-semibold text-muted-foreground"
            >
              {t(key)}
            </div>
          ))}
          {cells.map((cell) => {
            const workouts = days.get(cell.key) ?? [];
            const date = dayLabel.format(cell.date);
            return (
              <div
                key={cell.key}
                role="group"
                aria-label={date}
                className={`min-w-0 space-y-2 rounded-lg border p-3 lg:min-h-32 lg:p-2 ${workouts.length ? '' : 'hidden lg:block'} ${cell.inMonth ? 'bg-card' : 'bg-muted/30 text-muted-foreground'}`}
              >
                <time
                  dateTime={cell.key}
                  aria-current={cell.key === todayKey ? 'date' : undefined}
                  className="block text-sm font-medium aria-[current=date]:font-bold aria-[current=date]:underline"
                >
                  <span className="lg:hidden">{date}</span>
                  <span className="hidden lg:inline">{cell.date.getDate()}</span>
                </time>
                {workouts.map((workout) => {
                  const status = t(statusKeys[workoutCalendarStatus(workout, now)]);
                  return (
                    <Link
                      key={workout.id}
                      href={`/workouts/${workout.id}`}
                      className="block min-h-11 space-y-1 rounded-md bg-secondary p-2 text-sm font-medium [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <span className="block">{workout.title}</span>
                      <span className="flex flex-wrap gap-x-2 text-xs font-normal">
                        {workout.scheduledAt && (
                          <time dateTime={workout.scheduledAt}>
                            {timeLabel.format(new Date(workout.scheduledAt))}
                          </time>
                        )}
                        <span>{status}</span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      {!query.isError && query.data?.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('empty')}
        </p>
      )}
    </main>
  );
}
