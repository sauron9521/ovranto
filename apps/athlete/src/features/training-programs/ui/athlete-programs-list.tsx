'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { assignmentCopy } from './assignment-copy';
import { useRouter } from 'next/navigation';

import {
  athleteAssignmentsListQueryOptions,
  AthleteAssignmentsListRequestError,
} from '../api/athlete-assignments-list-query';
import { Button } from '@shared/ui/button';
import { AssignedWorkoutDays } from './assigned-workout-days';
import {
  ASSIGNMENT_STATUSES,
  formatProgramDate,
  getAssignmentStatusLabel,
  getProgramListError,
  type AssignmentStatusFilter,
  type TrainingAssignmentItem,
} from '../lib/training-programs-list';

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; assignments: TrainingAssignmentItem[]; total: number; pages: number };

const englishStatuses = {
  ALL: 'All assignments',
  ACTIVE: 'Active',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  TERMINATED: 'Ended',
};
export function AthleteProgramsList() {
  const locale = useLocale() === 'en' ? 'en' : 'uk';
  const t = assignmentCopy[locale];
  const router = useRouter();
  const queryClient = useQueryClient();
  const redirecting = useRef(false);
  const [status, setStatus] = useState<AssignmentStatusFilter>('ALL');
  const [page, setPage] = useState(1);
  const query = useQuery(athleteAssignmentsListQueryOptions(status, page));
  const unauthenticated =
    query.error instanceof AthleteAssignmentsListRequestError && query.error.status === 401;

  useEffect(() => {
    if (unauthenticated && !redirecting.current) {
      redirecting.current = true;
      queryClient.clear();
      router.replace('/login');
    }
  }, [unauthenticated, queryClient, router]);

  function changeStatus(next: AssignmentStatusFilter) {
    setStatus(next);
    setPage(1);
  }

  function changePage(next: number) {
    setPage(next);
  }

  function retry() {
    void query.refetch();
  }

  let state: ListState;
  if (query.isPending || unauthenticated) {
    state = { kind: 'loading' };
  } else if (query.isError) {
    state = {
      kind: 'error',
      message:
        query.error instanceof AthleteAssignmentsListRequestError
          ? query.error.message
          : getProgramListError(),
    };
  } else {
    state = {
      kind: 'ready',
      assignments: query.data.assignments,
      total: query.data.total,
      pages: query.data.pages,
    };
  }

  const stalePage = state.kind === 'ready' && page > Math.max(1, state.pages);

  // Do not render cached private assignment data after an authentication failure.
  if (unauthenticated) return null;

  return (
    <main className="mx-auto max-w-5xl space-y-7 px-6 py-12">
      <header className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">{t.eyebrow}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{t.back}</h1>
        <p className="text-sm text-muted-foreground">{t.description}</p>
      </header>

      <section className="space-y-2 rounded-xl border bg-card p-5" aria-label={t.filters}>
        <label htmlFor="training-assignment-status" className="block text-sm font-medium">
          {t.filter}
        </label>
        <select
          id="training-assignment-status"
          value={status}
          onChange={(event) => changeStatus(event.target.value as AssignmentStatusFilter)}
          className="h-10 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"
        >
          {ASSIGNMENT_STATUSES.map((item) => (
            <option key={item.value} value={item.value}>
              {locale === 'en' ? englishStatuses[item.value] : item.label}
            </option>
          ))}
        </select>
      </section>

      {state.kind === 'loading' && (
        <p role="status" className="rounded-xl border bg-card p-6 text-muted-foreground">
          {t.listLoading}
        </p>
      )}

      {state.kind === 'error' && (
        <section role="alert" className="space-y-3 rounded-xl border bg-card p-6">
          <p className="text-sm text-destructive">
            {locale === 'uk' ? state.message : t.unavailable}
          </p>
          <Button type="button" variant="outline" onClick={retry}>
            {t.again}
          </Button>
        </section>
      )}

      {state.kind === 'ready' && (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {t.total} {state.total}
          </p>
          {state.assignments.length === 0 ? (
            <section className="rounded-xl border bg-card p-6">
              <h2 className="font-semibold">{stalePage ? t.pageEmpty : t.emptyList}</h2>
              {!stalePage && <p className="mt-2 text-sm text-muted-foreground">{t.noMatches}</p>}
            </section>
          ) : (
            <section aria-label={t.assignedPrograms} className="grid gap-4 sm:grid-cols-2">
              {state.assignments.map((assignment) => (
                <article
                  key={assignment.id}
                  className="min-w-0 space-y-3 rounded-xl border bg-card p-5 [overflow-wrap:anywhere]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h2 className="text-lg font-semibold">{assignment.version.title}</h2>
                    <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">
                      {locale === 'en'
                        ? englishStatuses[assignment.status]
                        : getAssignmentStatusLabel(assignment.status)}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t.version} {assignment.version.version} · {t.assigned}{' '}
                    {formatProgramDate(assignment.assignedAt, locale)}
                  </p>
                  {assignment.version.description && (
                    <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                      {assignment.version.description}
                    </p>
                  )}
                  {assignment.version.durationWeeks !== null && (
                    <p className="text-sm">
                      {t.duration} {assignment.version.durationWeeks} {t.weekUnit}
                    </p>
                  )}
                  {assignment.completedAt && (
                    <p className="text-sm text-muted-foreground">
                      {t.completed} {formatProgramDate(assignment.completedAt, locale)}
                    </p>
                  )}
                  {assignment.endedAt && (
                    <p className="text-sm text-muted-foreground">
                      {t.ended} {formatProgramDate(assignment.endedAt, locale)}
                    </p>
                  )}
                  <Button asChild className="min-h-11">
                    <Link
                      prefetch={false}
                      href={'/athlete/programs/' + encodeURIComponent(assignment.id)}
                    >
                      {t.details}
                    </Link>
                  </Button>
                  {assignment.status === 'ACTIVE' &&
                    assignment.trainerAthlete.status === 'ACTIVE' &&
                    assignment.version.status === 'PUBLISHED' && (
                      <AssignedWorkoutDays assignment={assignment} />
                    )}
                </article>
              ))}
            </section>
          )}
          <div className="text-sm">
            <Link href="/workouts" className="font-medium underline-offset-4 hover:underline">
              {t.workouts}
            </Link>
          </div>
          {(page > 1 || state.pages > 1) && (
            <nav aria-label={t.pages} className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={page <= 1}
                onClick={() => changePage(Math.max(1, Math.min(page - 1, state.pages)))}
              >
                {t.previous}
              </Button>
              {!stalePage && (
                <span className="text-sm text-muted-foreground">
                  {t.page} {page} {t.of} {state.pages}
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={page >= state.pages}
                onClick={() => changePage(page + 1)}
              >
                {t.next}
              </Button>
            </nav>
          )}
        </>
      )}
    </main>
  );
}
