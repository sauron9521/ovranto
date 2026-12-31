'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AsyncFeedback } from '@ovranto/ui-web';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import { workoutListQueryOptions, WorkoutListRequestError } from '../api/workouts-list-query';
import { WorkoutHistoryExport } from './workout-history-export';
import { Button } from '@shared/ui/button';
import {
  formatWorkoutDate,
  getWorkoutListErrorKey,
  WORKOUT_FILTERS,
  type WorkoutFilter,
  type WorkoutListItem,
  type WorkoutStatus,
} from '../lib/workouts-list';

const filterTranslationKeys = {
  ALL: 'filterAll',
  PLANNED: 'filterPlanned',
  IN_PROGRESS: 'filterInProgress',
  COMPLETED: 'filterCompleted',
  CANCELLED: 'filterCancelled',
} as const satisfies Record<WorkoutFilter, string>;

const statusTranslationKeys = {
  PLANNED: 'statusPlanned',
  IN_PROGRESS: 'statusInProgress',
  COMPLETED: 'statusCompleted',
  CANCELLED: 'statusCancelled',
} as const satisfies Record<WorkoutStatus, string>;

type WorkoutsState =
  | { kind: 'loading' }
  | { kind: 'error'; key: ReturnType<typeof getWorkoutListErrorKey> }
  | { kind: 'ready'; workouts: WorkoutListItem[]; total: number; totalPages: number };

export function WorkoutsList({ owner }: { owner: string }) {
  const t = useTranslations('web.workoutList');
  const templates = useTranslations('web.receivedTemplates');
  const own = useTranslations('web.ownTemplates');
  const locale = useLocale() === 'en' ? 'en' : 'uk';
  const router = useRouter();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<WorkoutFilter>('ALL');
  const [page, setPage] = useState(1);
  const query = useQuery(workoutListQueryOptions(filter, page));

  const [denied, setDenied] = useState<401 | 403 | 'owner' | null>(null);
  const unauthenticated =
    denied === 401 ||
    (query.error instanceof WorkoutListRequestError && query.error.status === 401);

  useEffect(() => {
    if (unauthenticated || denied) queryClient.clear();
    if (unauthenticated) {
      router.replace('/login');
    }
  }, [unauthenticated, denied, queryClient, router]);

  function selectFilter(next: WorkoutFilter) {
    setFilter(next);
    setPage(1);
  }

  function changePage(next: number) {
    setPage(next);
  }

  function retry() {
    void query.refetch();
  }

  const state: WorkoutsState = query.isPending
    ? { kind: 'loading' }
    : query.isError
      ? {
          kind: 'error',
          key: getWorkoutListErrorKey(
            query.error instanceof WorkoutListRequestError ? query.error.status : undefined,
          ),
        }
      : {
          kind: 'ready',
          workouts: query.data.workouts,
          total: query.data.total,
          totalPages: query.data.totalPages,
        };

  const stalePage = state.kind === 'ready' && page > Math.max(1, state.totalPages);

  // No cached private content is rendered after the server responds with 401.
  if (unauthenticated) return null;
  if (denied)
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-6">
        <p role="alert">{denied === 'owner' ? t('accountChanged') : t('errorForbidden')}</p>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          {t('retry')}
        </Button>
      </main>
    );

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:space-y-7 sm:px-6 sm:py-12">
      <div className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">{t('journal')}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('description')}</p>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Button size="touch" className="h-auto min-h-11 whitespace-normal text-center px-2" asChild>
          <Link href="/workouts/new">{t('create')}</Link>
        </Button>
        <Button
          size="touch"
          className="h-auto min-h-11 whitespace-normal text-center px-2"
          asChild
          variant="outline"
        >
          <Link href="/workouts/calendar">{t('calendar')}</Link>
        </Button>
        <Button
          size="touch"
          className="h-auto min-h-11 whitespace-normal text-center px-2"
          asChild
          variant="outline"
        >
          <Link prefetch={false} href="/workouts/my-templates">
            {own('title')}
          </Link>
        </Button>
        <Button
          size="touch"
          className="h-auto min-h-11 whitespace-normal text-center px-2"
          asChild
          variant="outline"
        >
          <Link prefetch={false} href="/workouts/templates">
            {templates('title')}
          </Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <label htmlFor="workout-status" className="block text-sm font-medium">
            {t('status')}
          </label>
          <select
            id="workout-status"
            value={filter}
            onChange={(event) => selectFilter(event.target.value as WorkoutFilter)}
            className="h-11 max-w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {WORKOUT_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(filterTranslationKeys[option.value])}
              </option>
            ))}
          </select>
        </div>
        {state.kind === 'ready' && (
          <p className="text-sm text-muted-foreground" role="status">
            {t('found', { count: state.total })}
          </p>
        )}
      </div>

      {state.kind === 'ready' && filter === 'COMPLETED' && state.workouts.length > 0 && (
        <WorkoutHistoryExport key={page} owner={owner} onDenied={setDenied} />
      )}

      {state.kind === 'loading' && <AsyncFeedback state="loading" message={t('loading')} />}

      {state.kind === 'error' && (
        <AsyncFeedback
          state="error"
          message={t(state.key)}
          onRetry={retry}
          retryLabel={t('retry')}
        />
      )}

      {state.kind === 'ready' && state.workouts.length === 0 && (
        <section className="rounded-xl border bg-card p-8">
          <h2 className="font-semibold">{t(stalePage ? 'pageEmpty' : 'emptyTitle')}</h2>
          {!stalePage && (
            <p className="mt-2 text-sm text-muted-foreground">
              {filter === 'ALL' ? t('emptyAll') : t('emptyFilter')}
            </p>
          )}
          {!stalePage && filter !== 'ALL' && (
            <Button
              type="button"
              size="touch"
              variant="outline"
              className="mt-4"
              onClick={() => selectFilter('ALL')}
            >
              {t('filterAll')}
            </Button>
          )}
        </section>
      )}

      {state.kind === 'ready' && state.workouts.length > 0 && (
        <section aria-label={t('list')} className="grid gap-4 sm:grid-cols-2">
          {state.workouts.map((workout) => (
            <article
              key={workout.id}
              className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="font-semibold">{workout.title}</h2>
                <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">
                  {t(statusTranslationKeys[workout.status])}
                </span>
              </div>
              <dl className="space-y-2 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">{t('date')}</dt>
                  <dd className="text-right">{formatWorkoutDate(workout.scheduledAt, locale)}</dd>
                </div>
                {'exerciseCount' in workout && typeof workout.exerciseCount === 'number' && (
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-muted-foreground">{t('exercises')}</dt>
                    <dd>{workout.exerciseCount}</dd>
                  </div>
                )}
              </dl>
              <Link
                href={`/workouts/${workout.id}`}
                aria-label={`${t('details')}: ${workout.title}`}
                className="mt-auto inline-flex min-h-11 items-center self-start text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {t('details')}
              </Link>
            </article>
          ))}
        </section>
      )}

      {state.kind === 'ready' && (page > 1 || state.totalPages > 1) && (
        <nav aria-label={t('pages')} className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="outline"
            type="button"
            size="touch"
            disabled={page <= 1}
            onClick={() => changePage(Math.max(1, Math.min(page - 1, state.totalPages)))}
          >
            {t('back')}
          </Button>
          {!stalePage && (
            <span className="text-sm text-muted-foreground">
              {t('page', { page, total: Math.max(1, state.totalPages) })}
            </span>
          )}
          <Button
            variant="outline"
            type="button"
            size="touch"
            disabled={page >= state.totalPages}
            onClick={() => changePage(page + 1)}
          >
            {t('next')}
          </Button>
        </nav>
      )}
    </main>
  );
}
