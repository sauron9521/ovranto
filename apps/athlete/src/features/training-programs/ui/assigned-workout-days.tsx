'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import { assignedDaysQuery, AssignmentAccessError, planWorkout } from '../api/assigned-workout';
import type { TrainingAssignmentItem } from '../lib/training-programs-list';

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

export function AssignedWorkoutDays({ assignment }: { assignment: TrainingAssignmentItem }) {
  const t = labels[useLocale() === 'en' ? 'en' : 'uk'];
  const id = useId();
  const [open, setOpen] = useState(false);
  const lock = useRef(false);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const authFailure = useAuthFailure();
  const days = useQuery({ ...assignedDaysQuery(assignment), enabled: open });
  const create = useMutation({
    mutationFn: (dayId: string) => planWorkout(assignment, dayId),
    retry: false,
    networkMode: 'always',
    onSuccess: (outcome, dayId) => {
      if (outcome.kind === 'saved') setSaved((previous) => ({ ...previous, [dayId]: outcome.id }));
    },
    onSettled: () => {
      lock.current = false;
    },
  });
  const result = create.data;
  const expired =
    (days.error instanceof AssignmentAccessError && days.error.status === 401) ||
    result?.kind === 'expired';
  useEffect(() => {
    if (expired) authFailure({ status: 401 });
  }, [expired, authFailure]);
  if (expired) return null;
  const blocked = days.isError || result?.kind === 'unavailable';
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
                create.reset();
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
              const selected = create.variables === day.id;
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
                  {saved[day.id] ? (
                    <Button asChild>
                      <a href={'/workouts/' + saved[day.id]}>{t.open}</a>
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
                        create.mutate(day.id);
                      }}
                    >
                      {selected && create.isPending ? t.pending : t.plan}
                    </Button>
                  )}
                  {selected && result && result.kind !== 'saved' && result.kind !== 'expired' && (
                    <p role="alert">{t[result.kind]}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
