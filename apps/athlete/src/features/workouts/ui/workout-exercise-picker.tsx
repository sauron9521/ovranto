'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { blankSet, ownCatalogExercise, type LocalExercise } from '../lib/own-template-editor';

import { useAuthFailure } from '@shared/api/use-auth-failure';
import { exerciseListQueryOptions, ExerciseListRequestError } from '@features/exercises/client';
import { Button } from '@shared/ui/button';
import type { ExerciseListItem } from '../lib/create-workout';

type PickerState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; items: ExerciseListItem[]; pages: number };

export function WorkoutExercisePicker({
  selectedIds,
  onSelect,
  disabled,
}: {
  selectedIds: readonly string[];
  onSelect: (exercise: ExerciseListItem) => void;
  disabled: boolean;
}) {
  const onAuthFailure = useAuthFailure();
  const t = useTranslations('web.exerciseCatalog');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const searching = search.trim() !== debouncedSearch;
  const query = useQuery({
    ...exerciseListQueryOptions({
      search: debouncedSearch,
      page,
      exerciseType: 'ALL',
      muscleGroup: '',
      equipment: '',
    }),
    enabled: !searching,
  });
  const unauthenticated =
    query.error instanceof ExerciseListRequestError && query.error.status === 401;

  useEffect(() => {
    if (query.error instanceof ExerciseListRequestError) {
      onAuthFailure(query.error);
    }
  }, [query.error, onAuthFailure]);

  function updateSearch(value: string) {
    setSearch(value);
    setPage(1);
  }

  function updatePage(next: number) {
    setPage(next);
  }

  const state: PickerState =
    searching || query.isPending || query.isFetching || unauthenticated
      ? { kind: 'loading' }
      : query.isError
        ? {
            kind: 'error',
            message:
              query.error instanceof ExerciseListRequestError
                ? query.error.message
                : 'Каталог вправ недоступний.',
          }
        : { kind: 'ready', items: query.data.exercises, pages: query.data.pages };

  const stalePage = state.kind === 'ready' && page > Math.max(1, state.pages);

  // Never expose cached private exercise entries after a 401.
  if (unauthenticated) return null;

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5" aria-label="Каталог вправ">
      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Додати вправу</h2>
        <label htmlFor="exercise-search" className="block text-sm text-muted-foreground">
          Пошук за назвою
        </label>
        <input
          id="exercise-search"
          type="search"
          value={search}
          maxLength={100}
          disabled={disabled}
          onChange={(event) => updateSearch(event.target.value)}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        />
      </div>
      {state.kind === 'loading' && (
        <p role="status" className="text-sm text-muted-foreground">
          Шукаємо вправи…
        </p>
      )}
      {state.kind === 'error' && (
        <div className="space-y-2" role="alert">
          <p className="text-sm text-destructive">{state.message}</p>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => void query.refetch()}
          >
            Повторити
          </Button>
        </div>
      )}
      {state.kind === 'ready' && (
        <>
          {state.items.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {stalePage ? t('pageEmpty') : 'Вправ не знайдено.'}
            </p>
          )}
          <ul className="space-y-2">
            {state.items.map((exercise) => {
              const selected = selectedIds.includes(exercise.id);
              return (
                <li key={exercise.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{exercise.name}</p>
                    <p className="text-xs text-muted-foreground">{exercise.exerciseType}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || selected}
                    onClick={() => onSelect(exercise)}
                  >
                    {selected ? 'Додано' : 'Додати'}
                  </Button>
                </li>
              );
            })}
          </ul>
          {(page > 1 || state.pages > 1) && (
            <nav aria-label="Сторінки каталогу" className="flex items-center justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={disabled || page <= 1}
                onClick={() => updatePage(Math.max(1, Math.min(page - 1, state.pages)))}
              >
                Назад
              </Button>
              {!stalePage && (
                <span className="text-sm text-muted-foreground">
                  {page} / {Math.max(1, state.pages)}
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={disabled || page >= state.pages}
                onClick={() => updatePage(page + 1)}
              >
                Далі
              </Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

export function OwnTemplateExercisePicker({
  actorId,
  disabled,
  onAdd,
}: {
  actorId: string;
  disabled: boolean;
  onAdd: (exercise: LocalExercise) => void;
}) {
  const t = useTranslations('web.ownTemplates'),
    common = useTranslations('web.receivedTemplates'),
    exerciseText = useTranslations('web.exerciseCatalog'),
    auth = useAuthFailure();
  const [term, setTerm] = useState(''),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const query = useQuery({
    ...exerciseListQueryOptions({
      search,
      page,
      exerciseType: 'ALL',
      muscleGroup: '',
      equipment: '',
    }),
    enabled: !!search && !disabled,
  });
  const denied =
    query.error instanceof ExerciseListRequestError && [401, 403].includes(query.error.status ?? 0);
  useEffect(() => {
    if (query.error instanceof ExerciseListRequestError) auth(query.error);
  }, [query.error, auth]);
  const current = term.trim() === search;
  const pages = query.data?.pages ?? 1;
  const rows =
    current && !query.isError && !query.isFetching && !query.isPending
      ? (query.data?.exercises.filter((row) => ownCatalogExercise(row, actorId)) ?? [])
      : [];
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <label className="block text-sm">
        {t('search')}
        <input
          className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3"
          value={term}
          maxLength={100}
          disabled={disabled}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (!disabled && term.trim()) {
                setSearch(term.trim());
                setPage(1);
              }
            }
          }}
        />
      </label>
      <Button
        type="button"
        variant="outline"
        disabled={disabled || !term.trim()}
        onClick={() => {
          setSearch(term.trim());
          setPage(1);
        }}
      >
        {t('find')}
      </Button>
      {search && current && query.isFetching && <p role="status">{t('searching')}</p>}
      {search && current && query.isError && (
        <p role="alert">{denied ? common('forbidden') : t('searchFailed')}</p>
      )}
      {search && current && !query.isFetching && !query.isPending && !query.isError && (
        <>
          {!rows.length ? (
            <p>{page > Math.max(1, pages) ? exerciseText('pageEmpty') : t('noExercises')}</p>
          ) : (
            <ul className="space-y-2">
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
                >
                  <span className="min-w-0 break-words">{row.name}</span>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    aria-label={t('addExercise') + ': ' + row.name}
                    onClick={() =>
                      onAdd({
                        key: crypto.randomUUID(),
                        exerciseId: row.id,
                        name: row.name,
                        notes: '',
                        sets: [{ key: crypto.randomUUID(), fields: blankSet() }],
                      })
                    }
                  >
                    {t('addExercise')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled || page <= 1}
              onClick={() => setPage(Math.max(1, Math.min(page - 1, pages)))}
            >
              {common('previous')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || page >= pages}
              onClick={() => setPage(page + 1)}
            >
              {common('next')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
