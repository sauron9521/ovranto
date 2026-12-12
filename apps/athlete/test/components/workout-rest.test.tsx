import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { defaultWorkoutPreferences } from '@ovranto/domain';

import { WorkoutRestProvider, WorkoutRestScope, SetRest } from '@features/workouts/ui/workout-rest';
import { RestConfirmation } from '@features/workouts/model/rest-confirmation';
import type { WorkoutDetailsData } from '@features/workouts/lib/workout-details';
import type { WorkoutSetData } from '@features/workouts/lib/workout-set-form';

const start = new Date('2026-01-15T12:00:00Z').getTime();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Confirm({ seconds }: { seconds: number | null }) {
  const confirm = useContext(RestConfirmation);
  return (
    <button
      onClick={() =>
        confirm?.({ id: 'first', status: 'COMPLETED', restSeconds: seconds } as WorkoutSetData)
      }
    >
      Confirm
    </button>
  );
}

function view({
  account = 'owner',
  id = 'session',
  status = 'PENDING',
  workoutStatus = 'IN_PROGRESS',
  seconds = null,
  auto = true,
  away = false,
}: {
  account?: string;
  id?: string;
  status?: string;
  workoutStatus?: string;
  seconds?: number | null;
  auto?: boolean | null;
  away?: boolean;
} = {}) {
  const workout = {
    id,
    status: workoutStatus,
    exercises: [{ sets: [{ id: 'first', status }] }],
  } as unknown as WorkoutDetailsData;
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={getMessages('en')}>
      <WorkoutRestProvider>
        {!away && (
          <WorkoutRestScope
            key={account + id}
            accountId={account}
            workout={workout}
            preferences={
              auto === null ? null : { ...defaultWorkoutPreferences, autoRestTimer: auto }
            }
            editingSetId={null}
          >
            <Confirm seconds={seconds} />
            <SetRest setId="first" />
          </WorkoutRestScope>
        )}
      </WorkoutRestProvider>
    </NextIntlClientProvider>
  );
}

test('default timer follows its deadline across navigation, preference changes and foregrounding', () => {
  const { rerender } = render(view());
  fireEvent.click(screen.getByText('Confirm'));
  rerender(view({ status: 'COMPLETED' }));
  expect(screen.getByRole('timer').textContent).toBe('01:30');
  rerender(view({ away: true }));
  vi.setSystemTime(start + 30000);
  rerender(view({ status: 'COMPLETED', auto: false }));
  expect(screen.getByRole('timer').textContent).toBe('01:00');
  vi.setSystemTime(start + 91000);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.getByText('Rest complete')).toBeTruthy();
  fireEvent.click(screen.getByText('Dismiss'));
  expect(screen.queryByText('Rest complete')).toBeNull();
});

test.each([
  { auto: false },
  { auto: null },
  { seconds: 0 },
  { status: 'COMPLETED' },
  { status: 'SKIPPED' },
])('does not start for %j', (options) => {
  const { rerender } = render(view(options));
  fireEvent.click(screen.getByText('Confirm'));
  rerender(view({ status: 'COMPLETED' }));
  expect(screen.queryByRole('timer')).toBeNull();
});

test('one workout cannot display another timer and account changes clear the deadline', () => {
  const { rerender } = render(view({ seconds: 45 }));
  fireEvent.click(screen.getByText('Confirm'));
  const completed = { status: 'COMPLETED' };
  rerender(view(completed));
  expect(screen.getByRole('timer').textContent).toBe('00:45');
  rerender(view({ ...completed, id: 'other' }));
  expect(screen.queryByRole('timer')).toBeNull();
  rerender(view({ ...completed, account: 'other' }));
  rerender(view(completed));
  expect(screen.queryByRole('timer')).toBeNull();
});
