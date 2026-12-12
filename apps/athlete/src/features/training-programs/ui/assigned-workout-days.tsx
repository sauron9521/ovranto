'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import { assignedDaysQuery, AssignmentAccessError, planWorkout } from '../api/assigned-workout';
import { trainingProgramQueryKeys } from '../lib/training-program-query-keys';
import type { Source } from '../api/assigned-workout';

const labels = {
  uk: {
    show: 'Переглянути тренування',
    hide: 'Згорнути тренування',
    week: 'Тиждень',
    day: 'День',
    loading: 'Завантажуємо…',
    empty: 'Немає тренувань.',
    plan: 'Запланувати тренування',
    pending: 'Створюємо…',
    open: 'Відкрити тренування',
    retry: 'Оновити дані',
    unavailable: 'Тренування недоступне. Оновіть дані програми.',
    uncertain:
      'Результат не підтверджено. Перевірте мої тренування або повторіть дію в цій вкладці.',
    limited: 'Забагато запитів. Спробуйте пізніше.',
    storage: 'Потрібен доступ до сховища вкладки. Запит не надіслано.',
  },
  en: {
    show: 'View workouts',
    hide: 'Hide workouts',
    week: 'Week',
    day: 'Day',
    loading: 'Loading…',
    empty: 'No workouts.',
    plan: 'Plan workout',
    pending: 'Creating…',
    open: 'Open workout',
    retry: 'Refresh details',
    unavailable: 'Workout unavailable. Refresh the program details.',
    uncertain: 'Result unconfirmed. Check your workouts or retry in this tab.',
    limited: 'Too many requests. Try again later.',
    storage: 'Tab storage is required. No request was sent.',
  },
};

export function useWorkoutPlanner(assignment: Source) {
  const t = labels[useLocale() === 'en' ? 'en' : 'uk'];
  const queryClient = useQueryClient();
  const lock = useRef(false);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: (dayId: string) => planWorkout(assignment, dayId),
    retry: false,
    networkMode: 'always',
    onSuccess: (outcome, dayId) => {
      if (outcome.kind === 'saved') {
        setSaved((previous) => ({ ...previous, [dayId]: outcome.id }));
        void queryClient.invalidateQueries({
          queryKey: trainingProgramQueryKeys.assignmentPreview(assignment.athleteId, assignment.id),
        });
      }
    },
    onSettled: () => {
      lock.current = false;
    },
  });
  const result = create.data;

  function action(dayId: string, label: string) {
    const selected = create.variables === dayId;
    return (
      <>
        {saved[dayId] ? (
          <Button asChild>
            <a href={'/workouts/' + saved[dayId]}>{t.open}</a>
          </Button>
        ) : (
          <Button
            type="button"
            className="min-h-11 max-w-full whitespace-normal"
            aria-label={t.plan + ': ' + label}
            disabled={create.isPending || (result?.kind === 'uncertain' && !selected)}
            onClick={() => {
              if (lock.current) return;
              lock.current = true;
              create.mutate(dayId);
            }}
          >
            {selected && create.isPending ? t.pending : t.plan}
          </Button>
        )}
        {selected && result && result.kind !== 'saved' && result.kind !== 'expired' && (
          <p role="alert">{t[result.kind]}</p>
        )}
      </>
    );
  }
  return {
    action,
    expired: result?.kind === 'expired',
    unavailable: result?.kind === 'unavailable',
    reset: create.reset,
    pending: create.isPending,
    uncertain: result?.kind === 'uncertain',
  };
}

export function AssignedWorkoutDays({ assignment }: { assignment: Source }) {
  const t = labels[useLocale() === 'en' ? 'en' : 'uk'];
  const id = useId();
  const [open, setOpen] = useState(false);
  const planner = useWorkoutPlanner(assignment);
  const authFailure = useAuthFailure();
  const days = useQuery({ ...assignedDaysQuery(assignment), enabled: open });
  const expired =
    (days.error instanceof AssignmentAccessError && days.error.status === 401) || planner.expired;
  useEffect(() => {
    if (expired) authFailure({ status: 401 });
  }, [expired, authFailure]);
  if (expired) return null;
  const blocked = days.isError || planner.unavailable;
  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? t.hide : t.show}
      </Button>
      <div hidden={!open} id={id}>
        {blocked ? (
          <div role="alert">
            <p>{t.unavailable}</p>
            <Button
              type="button"
              onClick={() => {
                planner.reset();
                void days.refetch();
              }}
            >
              {t.retry}
            </Button>
          </div>
        ) : days.isPending || days.isFetching ? (
          <p role="status">{t.loading}</p>
        ) : !days.data.length ? (
          <p>{t.empty}</p>
        ) : (
          <ul className="divide-y">
            {days.data.map((day) => {
              const label =
                t.week +
                ' ' +
                day.weekNumber +
                ' · ' +
                t.day +
                ' ' +
                day.dayNumber +
                ' — ' +
                day.title;
              return (
                <li key={day.id} className="space-y-2 py-3">
                  <h3 className="break-words font-medium">{label}</h3>
                  {planner.action(day.id, label)}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
