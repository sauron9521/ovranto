import { render } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import { describe, expect, it } from 'vitest';
import type { WorkoutDetails } from '@/features/workouts/details';
import { setDifferences, workoutTotals } from '@/screens/workouts/model/workout-comparison';
import { WorkoutComparison } from '@/screens/workouts/ui/workout-comparison';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';

type Exercise = WorkoutDetails['exercises'][number];
type WorkoutSet = Exercise['sets'][number];

function set(fields: Partial<WorkoutSet>): WorkoutSet {
  return { status: 'COMPLETED', ...fields } as WorkoutSet;
}

function exercise(type: Exercise['exerciseTypeSnapshot'], ...sets: WorkoutSet[]): Exercise {
  return { exerciseTypeSnapshot: type, sets } as Exercise;
}

describe('Completed workout comparisons', () => {
  it('uses a separate paired cohort for each total and only strength sets for volume', () => {
    const both = set({
      plannedReps: 10,
      actualReps: 8,
      plannedWeightKg: '50.25',
      actualWeightKg: '60.25',
    });
    const exercises = [
      exercise(
        'STRENGTH',
        both,
        set({ plannedReps: 6, actualReps: 7, plannedWeightKg: '25', actualWeightKg: null }),
        set({ ...both, status: 'SKIPPED' }),
        set({ ...both, status: 'PENDING' }),
        set({ plannedReps: 5, actualReps: null, actualWeightKg: '10' }),
        set({ plannedWeightKg: '7', actualReps: 8, actualWeightKg: '20' }),
      ),
      exercise(
        'CARDIO',
        set({
          ...both,
          plannedDurationSeconds: 60,
          actualDurationSeconds: 75,
          plannedDistanceMeters: '100.99',
          actualDistanceMeters: '100.01',
        }),
      ),
    ];
    expect(workoutTotals(exercises)).toEqual([
      { metric: 'reps', count: 3, plan: 26, result: 23, delta: -3 },
      { metric: 'volume', count: 1, plan: 502.5, result: 482, delta: -20.5 },
      { metric: 'duration', count: 1, plan: 60, result: 75, delta: 15 },
      { metric: 'distance', count: 1, plan: 100.99, result: 100.01, delta: -0.98 },
    ]);
  });

  it('retains zero values and computes decimal totals without floating point drift', () => {
    expect(
      workoutTotals([
        exercise(
          'CARDIO',
          set({ plannedDistanceMeters: '0.10', actualDistanceMeters: '0' }),
          set({ plannedDistanceMeters: '0.20', actualDistanceMeters: '0.3' }),
        ),
      ]),
    ).toEqual([{ metric: 'distance', count: 2, plan: 0.3, result: 0.3, delta: 0 }]);
    expect(
      setDifferences(
        set({
          plannedWeightKg: '0.00',
          actualWeightKg: '0',
          targetRpe: '8.1',
          rpe: '8.2',
          targetRir: 2,
          rir: 0,
          restSeconds: 60,
        }),
      ),
    ).toEqual([
      { metric: 'weight', delta: 0 },
      { metric: 'rpe', delta: 0.1 },
      { metric: 'rir', delta: -2 },
    ]);
  });

  it('does not invent differences for absent or invalid comparisons', () => {
    const invalid = set({
      plannedWeightKg: ' ',
      actualWeightKg: '0',
      plannedReps: null,
      actualReps: 4,
      plannedDistanceMeters: '1',
      actualDistanceMeters: 'NaN',
      targetRpe: '8',
      rpe: null,
      restSeconds: 0,
    });
    expect(setDifferences(invalid)).toEqual([]);
    expect(workoutTotals([exercise('STRENGTH', invalid)])).toEqual([]);
  });

  it('labels the paired denominator, sign and unit for assistive technologies', async () => {
    const view = await render(
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutComparison
          completed={2}
          skipped={1}
          exercises={[
            exercise(
              'CARDIO',
              set({ plannedDistanceMeters: '100', actualDistanceMeters: '102.5' }),
              set({ actualDistanceMeters: '125' }),
              set({ status: 'SKIPPED' }),
            ),
          ]}
        />
      </IntlProvider>,
    );
    expect(view.getByText('Sets completed 2 · Skipped 1')).toBeTruthy();
    expect(view.getByText('100 → 102.5 (+2.5)')).toBeTruthy();
    expect(
      view.getByLabelText(
        'Distance, m. Included 1 of 2 completed sets. Plan 100, result 102.5, difference +2.5.',
      ),
    ).toBeTruthy();
  });

  it('explains the absence of paired totals without introducing a zero total', async () => {
    const view = await render(
      <IntlProvider locale="uk" messages={getMobileMessages('uk')}>
        <WorkoutComparison
          completed={1}
          skipped={0}
          exercises={[exercise('STRENGTH', set({ actualReps: 12 }))]}
        />
      </IntlProvider>,
    );
    expect(view.getByText(/Для підсумку потрібні/)).toBeTruthy();
    expect(view.queryByText(/→/)).toBeNull();
  });
});
