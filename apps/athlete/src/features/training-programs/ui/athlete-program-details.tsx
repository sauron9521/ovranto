'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import Link from 'next/link';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import { assignmentPreviewQuery, type AssignmentPreview } from '../api/assignment-preview';
import { AssignmentAccessError } from '../api/assigned-workout';
import { assignmentCopy } from './assignment-copy';
import { AssignmentPrescription } from './assignment-prescription';
import { useWorkoutPlanner } from './assigned-workout-days';

type Locale = 'uk' | 'en';
function WorkoutHistory({
  workouts,
  locale,
}: {
  workouts: AssignmentPreview['workouts'];
  locale: Locale;
}) {
  const t = assignmentCopy[locale];
  const [limit, setLimit] = useState(5);
  // Keep the API's newest-first ordering within each group. Names are not identifiers.
  const ordered = [
    ...workouts.filter((w) => w.status === 'IN_PROGRESS'),
    ...workouts.filter((w) => w.status !== 'IN_PROGRESS'),
  ];
  const formatter = new Intl.DateTimeFormat(locale === 'uk' ? 'uk-UA' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return (
    <section
      aria-labelledby="program-history"
      className="space-y-3 rounded-xl border bg-card p-4 sm:p-6"
    >
      <h2 id="program-history" className="text-xl font-semibold">
        {t.history}
      </h2>
      {!workouts.length ? (
        <p className="text-sm text-muted-foreground">{t.none}</p>
      ) : (
        <ul className="divide-y">
          {ordered.slice(0, limit).map((w) => {
            const date = w.completedAt ?? w.startedAt ?? w.scheduledAt;
            const action = w.status === 'IN_PROGRESS' ? t.resume : t.open;
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="font-medium">{w.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {t.states[w.status]}
                    {date && (
                      <>
                        {' '}
                        · <time dateTime={date}>{formatter.format(new Date(date))}</time>
                      </>
                    )}
                  </p>
                </div>
                <Button
                  asChild
                  variant={w.status === 'IN_PROGRESS' ? 'default' : 'outline'}
                  className="min-h-11"
                >
                  <a href={'/workouts/' + w.id} aria-label={action + ': ' + w.title}>
                    {action}
                  </a>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {ordered.length > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + 10)}>
          {t.more}
        </Button>
      )}
    </section>
  );
}

function Schedule({
  program,
  locale,
  refresh,
}: {
  program: AssignmentPreview;
  locale: Locale;
  refresh: () => void;
}) {
  const t = assignmentCopy[locale];
  const planner = useWorkoutPlanner(program);
  const authFailure = useAuthFailure();
  const [selected, setSelected] = useState<number>();
  const week = selected && program.weeks.includes(selected) ? selected : program.weeks[0];
  const days = program.version.workouts.filter((d) => d.weekNumber === week);
  useEffect(() => {
    if (planner.expired) authFailure({ status: 401 });
  }, [planner.expired, authFailure]);
  if (planner.expired) return null;
  if (planner.unavailable)
    return (
      <div role="alert">
        <p>{t.unavailable}</p>
        <Button
          onClick={() => {
            planner.reset();
            refresh();
          }}
        >
          {t.retry}
        </Button>
      </div>
    );
  return (
    <section aria-labelledby="program-schedule" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="program-schedule" className="text-xl font-semibold">
          {t.schedule}
        </h2>
        {week !== undefined && (
          <select
            aria-label={t.weeks}
            className="min-h-11 rounded-lg border bg-background px-3 font-medium"
            value={week}
            disabled={planner.pending || planner.uncertain}
            onChange={(e) => setSelected(Number(e.target.value))}
          >
            {program.weeks.map((n) => (
              <option key={n} value={n}>
                {t.week} {n}
              </option>
            ))}
          </select>
        )}
      </div>
      {!program.canPlan ? (
        <p className="rounded-lg bg-muted p-3">{t.readonly}</p>
      ) : (
        program.workouts.length > 0 && <p className="text-sm text-muted-foreground">{t.newHint}</p>
      )}
      {!days.length && <p>{t.empty}</p>}
      {days.map((day, index) => {
        const label = t.week + ' ' + week + ' · ' + t.day + ' ' + day.dayNumber + ' — ' + day.title;
        return (
          <details key={day.id} open={index === 0} className="rounded-xl border bg-card">
            <summary className="cursor-pointer rounded-xl p-4 font-semibold focus-visible:outline-2 focus-visible:outline-ring sm:p-5">
              <h3 className="inline">
                {t.day} {day.dayNumber} · {day.title}
              </h3>
            </summary>
            <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
              <AssignmentPrescription day={day} t={t} />
              {program.canPlan && planner.action(day.id, label)}
            </div>
          </details>
        );
      })}
    </section>
  );
}

export function AthleteProgramDetails({
  athleteId,
  assignmentId,
}: {
  athleteId: string;
  assignmentId: string;
}) {
  const locale = useLocale() === 'en' ? 'en' : 'uk';
  const t = assignmentCopy[locale];
  const authFailure = useAuthFailure();
  const query = useQuery(assignmentPreviewQuery(athleteId, assignmentId));
  const expired = query.error instanceof AssignmentAccessError && query.error.status === 401;
  useEffect(() => {
    if (expired) authFailure({ status: 401 });
  }, [expired, authFailure]);
  const refresh = () => void query.refetch();
  if (expired) return null;
  const program = query.data;
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 [overflow-wrap:anywhere] sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/athlete/programs"
          prefetch={false}
          className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
        >
          ← {t.back}
        </Link>
        <Button variant="outline" disabled={query.isFetching} onClick={refresh}>
          {t.retry}
        </Button>
      </div>
      {query.isError ? (
        <p role="alert">{t.unavailable}</p>
      ) : !program ? (
        <p role="status">{t.loading}</p>
      ) : (
        <>
          <header className="space-y-2">
            <p className="text-sm font-semibold text-muted-foreground">
              {t.version} {program.version.version}
            </p>
            <h1 className="text-2xl font-bold sm:text-3xl">{program.version.title}</h1>
            {program.version.description && (
              <p className="whitespace-pre-wrap text-muted-foreground">
                {program.version.description}
              </p>
            )}
          </header>
          <WorkoutHistory workouts={program.workouts} locale={locale} />
          <Schedule program={program} locale={locale} refresh={refresh} />
        </>
      )}
    </main>
  );
}
