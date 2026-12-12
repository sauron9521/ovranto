'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { WorkoutPreferences } from '@ovranto/domain';

import { RestConfirmation } from '../model/rest-confirmation';
import { Button } from '@shared/ui/button';
import type { WorkoutSetData } from '../lib/workout-set-form';
import type { WorkoutDetailsData } from '../lib/workout-details';

type Run = { accountId: string; workoutId: string; setId: string; deadline: number };
type Clock = { run: Run | null; setRun: (run: Run | null) => void };
const ClockContext = createContext<Clock | null>(null);

const VisibleRest = createContext<{ setId: string; deadline: number; skip: () => void } | null>(
  null,
);

export function WorkoutRestProvider({ children }: { children: ReactNode }) {
  // A single in-memory deadline survives client navigation within the protected layout.
  const [run, setRun] = useState<Run | null>(null);
  return <ClockContext.Provider value={{ run, setRun }}>{children}</ClockContext.Provider>;
}

export function WorkoutRestScope({
  accountId,
  workout,
  editingSetId,
  preferences,
  children,
}: {
  accountId: string;
  workout: WorkoutDetailsData;
  editingSetId: string | null;
  preferences: WorkoutPreferences | null;
  children: ReactNode;
}) {
  const clock = useContext(ClockContext);
  const active = workout.status === 'IN_PROGRESS';
  const live = useRef(false);
  useEffect(() => {
    live.current = active;
    return () => {
      live.current = false;
    };
  }, [active]);
  const run = clock?.run;
  const setRun = clock?.setRun;
  const sameWorkout = run?.workoutId === workout.id && run.accountId === accountId;
  useEffect(() => {
    if (run && (run.accountId !== accountId || (sameWorkout && !active))) setRun?.(null);
  }, [accountId, run, sameWorkout, active, setRun]);

  function confirmed(saved: WorkoutSetData) {
    if (!live.current || !setRun || saved.status !== 'COMPLETED') return;
    const wasPending = workout.exercises.some((exercise) =>
      exercise.sets.some((set) => set.id === saved.id && set.status === 'PENDING'),
    );
    if (!wasPending) return;
    const seconds = saved.restSeconds ?? preferences?.restDurationSeconds;
    if (
      !preferences?.autoRestTimer ||
      !seconds ||
      !Number.isInteger(seconds) ||
      seconds < 0 ||
      seconds > 86400
    ) {
      setRun(null);
      return;
    }
    setRun({
      accountId,
      workoutId: workout.id,
      setId: saved.id,
      deadline: Date.now() + seconds * 1000,
    });
  }

  const visible =
    run &&
    sameWorkout &&
    active &&
    preferences &&
    workout.exercises.some((exercise) =>
      exercise.sets.some((set) => set.id === run.setId && set.status === 'COMPLETED'),
    )
      ? { setId: editingSetId ?? run.setId, deadline: run.deadline, skip: () => setRun?.(null) }
      : null;
  return (
    <RestConfirmation.Provider value={confirmed}>
      <VisibleRest.Provider value={visible}>{children}</VisibleRest.Provider>
    </RestConfirmation.Provider>
  );
}

export function SetRest({ setId }: { setId: string }) {
  const rest = useContext(VisibleRest);
  if (!rest || rest.setId !== setId) return null;
  return <Countdown key={rest.deadline} deadline={rest.deadline} skip={rest.skip} />;
}

function Countdown({ deadline, skip }: { deadline: number; skip: () => void }) {
  const t = useTranslations('web.workoutRest');
  const [seconds, setSeconds] = useState(() =>
    Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
  );
  const running = seconds > 0;
  useEffect(() => {
    if (!running) return;
    const refresh = () => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    const timer = window.setInterval(refresh, 1000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [deadline, running]);
  const display = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary p-2 text-secondary-foreground">
      <span role="status" className="text-sm font-medium">
        {seconds ? t('label') : t('done')}
      </span>
      {seconds > 0 && (
        <span role="timer" aria-label={t('label')} className="text-lg font-semibold tabular-nums">
          {display}
        </span>
      )}
      <Button type="button" variant="outline" size="touch" onClick={skip}>
        {seconds ? t('skip') : t('dismiss')}
      </Button>
    </div>
  );
}
