import { IntlProvider } from 'react-intl';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render as renderNative, waitFor } from '@testing-library/react-native';

import {
  WorkoutSetRequestError,
  useWorkoutSetMutation,
  WorkoutSetOutcomeUnknownError,
} from '@/features/workouts/model/workout-set-mutation';
import { WorkoutSetRow } from '@/screens/workouts/ui/workout-set-row';

vi.mock('@/features/workouts/model/workout-set-mutation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workouts/model/workout-set-mutation')>()),
  useWorkoutSetMutation: vi.fn(),
}));

const mutateAsync = vi.fn();
const render = (element: React.ReactElement) =>
  renderNative(element, {
    wrapper: ({ children }) => (
      <IntlProvider locale="uk" messages={getMobileMessages('uk')}>
        {children}
      </IntlProvider>
    ),
  });

const set = {
  id: 'set-1',
  setNumber: 1,
  revision: 0,
  status: 'PENDING',
  plannedReps: 8,
  plannedWeightKg: '60',
  actualReps: null,
  actualWeightKg: null,
} as unknown as Parameters<typeof WorkoutSetRow>[0]['set'];

describe('WorkoutSetRow (React Native)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mutateAsync.mockResolvedValue({ id: 'set-1', status: 'COMPLETED' });
    vi.mocked(useWorkoutSetMutation).mockReturnValue({
      mutateAsync,
      reset: vi.fn(),
      isPending: false,
      isError: false,
    } as unknown as ReturnType<typeof useWorkoutSetMutation>);
  });

  it('compares paired fields with signed local decimals and no rest delta', async () => {
    const result = {
      ...set,
      status: 'COMPLETED' as const,
      actualReps: 10,
      actualWeightKg: '57.25',
      plannedDurationSeconds: 45,
      actualDurationSeconds: 45,
      plannedDistanceMeters: '100',
      actualDistanceMeters: '110.01',
      restSeconds: 0,
      targetRpe: '8',
      rpe: '7.5',
      targetRir: 1,
      rir: 0,
    };
    const view = await render(
      <WorkoutSetRow workoutId="workout-1" set={result} editable={false} showComparison />,
    );
    expect(
      view.getByText('Різниця +2 повт. · -2,75 кг · 0 с · +10,01 м · RPE -0,5 · RIR -1'),
    ).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it.each(['PENDING', 'SKIPPED'] as const)(
    'omits differences for %s even when measurements remain',
    async (status) => {
      const view = await render(
        <WorkoutSetRow
          workoutId="workout-1"
          set={{ ...set, status, actualReps: 6 }}
          editable={false}
          showComparison
        />,
      );
      expect(view.queryByTestId('set-difference-set-1')).toBeNull();
    },
  );

  it('keeps saved sets in an active session out of the history comparison', async () => {
    const view = await render(
      <WorkoutSetRow
        workoutId="workout-1"
        set={{ ...set, status: 'COMPLETED', actualReps: 10 }}
        editable
        showComparison
      />,
    );
    expect(view.queryByTestId('set-difference-set-1')).toBeNull();
  });

  it('records a timed distance set, keeps targets separate and displays the server result in English', async () => {
    const run = {
      ...set,
      revision: 7,
      plannedReps: null,
      plannedWeightKg: null,
      plannedDurationSeconds: 60,
      plannedDistanceMeters: '250',
      targetRpe: '8',
      targetRir: 2,
    };
    mutateAsync.mockResolvedValue({
      ...run,
      status: 'COMPLETED',
      revision: 8,
      actualDurationSeconds: 65,
      actualDistanceMeters: '250.5',
      restSeconds: 0,
      rpe: '7.5',
      rir: 0,
      notes: 'Intervals',
    });
    const view = await render(
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutSetRow workoutId="workout-1" set={run} editable />
      </IntlProvider>,
    );
    expect(view.getByText('Plan: 60 s · 250 m · RPE 8 · RIR 2')).toBeTruthy();
    expect(view.getByTestId('set-duration-set-1').props.value).toBe('60');
    expect(view.getByTestId('set-distance-set-1').props.value).toBe('250');
    expect(view.getByTestId('set-rpe-set-1').props.value).toBe('');
    expect(view.getByTestId('set-rir-set-1').props.value).toBe('');
    expect(view.queryByTestId('set-reps-set-1')).toBeNull();
    await fireEvent.press(view.getByTestId('set-more-set-1'));
    for (const [key, value] of Object.entries({
      duration: '65',
      distance: '250,5',
      rest: '0',
      rpe: '7.5',
      rir: '0',
      notes: ' Intervals ',
    })) {
      await fireEvent.changeText(view.getByTestId('set-' + key + '-set-1'), value);
    }
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        setId: 'set-1',
        body: {
          status: 'COMPLETED',
          expectedRevision: 7,
          actualReps: null,
          actualWeightKg: null,
          actualDurationSeconds: 65,
          actualDistanceMeters: 250.5,
          restSeconds: 0,
          rpe: 7.5,
          rir: 0,
          notes: 'Intervals',
        },
      }),
    );
    expect(view.getByText('Result: 65 s · 250.5 m · RPE 7.5 · RIR 0 · Rest 0 s')).toBeTruthy();
    expect(view.getByText('Intervals')).toBeTruthy();
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    expect(view.getByTestId('set-duration-set-1').props.value).toBe('65');
  });

  it('validates optional fields after collapse and never writes invalid input', async () => {
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.press(view.getByTestId('set-more-set-1'));
    await fireEvent.changeText(view.getByTestId('set-rpe-set-1'), '10.1');
    await fireEvent.press(view.getByTestId('set-more-set-1'));
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() =>
      expect(view.getByText('Введіть від 1 до 10, до одного десяткового знака.')).toBeTruthy(),
    );
    expect(view.getByTestId('set-rpe-set-1').props.value).toBe('10.1');
    await fireEvent.changeText(view.getByTestId('set-rpe-set-1'), '9');
    await waitFor(() => expect(view.queryByText(/Введіть від 1 до 10,/)).toBeNull());
    expect(view.getByTestId('set-rpe-set-1').props.value).toBe('9');
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('preserves saved nulls on edit, restores cancelled notes and sends deliberate clears', async () => {
    const saved = {
      ...set,
      status: 'COMPLETED' as const,
      revision: 4,
      actualDurationSeconds: 90,
      notes: 'Before',
      rir: 0,
      restSeconds: 0,
    };
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={saved} editable />);
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    await fireEvent.changeText(view.getByTestId('set-notes-set-1'), 'Discard');
    await fireEvent.press(view.getByTestId('set-edit-cancel-set-1'));
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    expect(view.getByTestId('set-notes-set-1').props.value).toBe('Before');
    for (const key of ['notes', 'duration', 'rir', 'rest'])
      await fireEvent.changeText(view.getByTestId('set-' + key + '-set-1'), '');
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        setId: set.id,
        body: {
          status: 'COMPLETED',
          expectedRevision: 4,
          actualReps: null,
          actualWeightKg: null,
          actualDurationSeconds: null,
          notes: null,
          rir: null,
          restSeconds: null,
        },
      }),
    );
  });

  it('keeps extra fields across an unrelated refresh and skips with only the current revision', async () => {
    const row = (snapshot: number) => (
      <WorkoutSetRow
        workoutId="workout-1"
        set={{ ...set, revision: 9 }}
        editable
        canonicalSnapshotAt={snapshot}
      />
    );
    const view = await render(row(100));
    await fireEvent.press(view.getByTestId('set-more-set-1'));
    await fireEvent.changeText(view.getByTestId('set-notes-set-1'), 'Keep during refresh');
    await view.rerender(row(101));
    expect(view.getByTestId('set-notes-set-1').props.value).toBe('Keep during refresh');
    await fireEvent.press(view.getByTestId('set-skip-set-1'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        setId: set.id,
        body: { status: 'SKIPPED', expectedRevision: 9 },
      }),
    );
  });

  it('requires a fresh read after a conflict before enabling either write', async () => {
    const error = new WorkoutSetRequestError('conflict', 8);
    mutateAsync.mockRejectedValueOnce(error);
    vi.mocked(useWorkoutSetMutation).mockReturnValue({
      mutateAsync,
      reset: () => {
        vi.mocked(useWorkoutSetMutation).mockReturnValue({
          mutateAsync,
          reset: vi.fn(),
          isPending: false,
          isError: false,
        } as unknown as ReturnType<typeof useWorkoutSetMutation>);
      },
      isPending: false,
      isError: true,
      error,
    } as ReturnType<typeof useWorkoutSetMutation>);
    const settled = vi.fn();
    const rest = vi.fn();
    const row = (version: number) => (
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalReadVersion={version}
        onWriteSettled={settled}
        onNewCompletion={rest}
      />
    );
    const view = await render(row(6));
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(settled).toHaveBeenCalledWith(set.id, 8));
    expect(view.queryByTestId('set-uncertain-set-1')).toBeNull();
    expect(view.getByText(/Підхід або тренування змінилися/).props.accessibilityRole).toBe('alert');
    await view.rerender(row(8));
    for (const button of ['complete', 'skip']) {
      const action = view.getByTestId('set-' + button + '-set-1');
      expect(action.props.accessibilityState.disabled).toBe(true);
      await fireEvent.press(action);
    }
    await view.rerender(row(9));
    expect(view.getByTestId('set-skip-set-1').props.accessibilityState.disabled).toBe(true);
    expect(view.getByText(/Стан отримано із сервера/)).toBeTruthy();
    await fireEvent.press(view.getByTestId('set-review-latest-set-1'));
    expect(view.getByTestId('set-skip-set-1').props.accessibilityState.disabled).toBe(false);
    expect(mutateAsync).toHaveBeenCalledOnce();
    expect(rest).not.toHaveBeenCalled();
  });

  it('preserves dirty entries across a newer server revision until explicitly discarded', async () => {
    const row = (revision: number, weight: string) => (
      <WorkoutSetRow
        workoutId="workout-1"
        set={{ ...set, revision, plannedWeightKg: weight }}
        editable
      />
    );
    const view = await render(row(0, '60'));
    await fireEvent.changeText(view.getByTestId('set-weight-set-1'), '72.5');
    await view.rerender(row(1, '65'));
    expect(view.getByTestId('set-weight-set-1').props.value).toBe('72.5');
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('set-review-latest-set-1'));
    expect(view.getByTestId('set-weight-set-1').props.value).toBe('65');
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(false);
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('keeps edits only after explicit review and uses the reviewed revision on the next write', async () => {
    const row = (revision: number, weight: string) => (
      <WorkoutSetRow
        workoutId="workout-1"
        set={{ ...set, revision, plannedWeightKg: weight }}
        editable
      />
    );
    const view = await render(row(0, '60'));
    await fireEvent.changeText(view.getByTestId('set-weight-set-1'), '72.5');
    await view.rerender(row(1, '65'));
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('set-review-keep-set-1'));
    expect(view.getByTestId('set-weight-set-1').props.value).toBe('72.5');
    expect(mutateAsync).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        setId: set.id,
        body: expect.objectContaining({ expectedRevision: 1, actualWeightKg: 72.5 }),
      }),
    );
  });

  it('keeps set writes disabled offline and never replays on reconnect', async () => {
    const row = (online: boolean) => (
      <WorkoutSetRow workoutId="workout-1" set={set} editable online={online} />
    );
    const view = await render(row(false));
    for (const button of ['complete', 'skip']) {
      const action = view.getByTestId('set-' + button + '-set-1');
      expect(action.props.accessibilityState.disabled).toBe(true);
      await fireEvent.press(action);
    }
    await view.rerender(row(true));
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(false);
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('localizes conflicting writes without exposing transport errors', async () => {
    vi.mocked(useWorkoutSetMutation).mockReturnValue({
      mutateAsync,
      isPending: false,
      isError: true,
      error: new WorkoutSetRequestError('conflict'),
    } as unknown as ReturnType<typeof useWorkoutSetMutation>);
    const view = await render(
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutSetRow workoutId="workout-1" set={set} editable />
      </IntlProvider>,
    );
    expect(
      view.getByText('The set or workout changed. Refresh the workout and review the result.'),
    ).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('reports saved-set edit start, cancel, successful save and cleanup to the workout guard', async () => {
    const onEditStart = vi.fn(() => true);
    const onEditEnd = vi.fn();
    const saved = { ...set, status: 'COMPLETED' as const, actualReps: 8, actualWeightKg: '60' };
    const view = await render(
      <WorkoutSetRow
        workoutId="workout-1"
        set={saved}
        editable
        onEditStart={onEditStart}
        onEditEnd={onEditEnd}
      />,
    );
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    expect(onEditStart).toHaveBeenCalledWith('set-1');
    await fireEvent.press(view.getByTestId('set-edit-cancel-set-1'));
    expect(onEditEnd).toHaveBeenCalledWith('set-1');
    onEditEnd.mockClear();
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(onEditEnd).toHaveBeenCalledWith('set-1'));
    onEditEnd.mockClear();
    await view.unmount();
    expect(onEditEnd).toHaveBeenCalledWith('set-1');
  });

  it('shows historical metrics separately and never replaces draft input or submits them', async () => {
    const hint = { setNumber: 1, setType: 'WORKING' as const, actualReps: 10, actualWeightKg: 0 };
    const row = (previousHint: typeof hint | undefined) => (
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutSetRow workoutId="workout-1" set={set} editable previousHint={previousHint} />
      </IntlProvider>
    );
    const view = await render(row(undefined));
    await fireEvent.changeText(view.getByTestId('set-weight-set-1'), '72.5');
    await fireEvent.changeText(view.getByTestId('set-reps-set-1'), '6');
    await view.rerender(row(hint));
    expect(view.getByText('Last time: 0 kg · 10 reps')).toBeTruthy();
    expect(view.getByTestId('set-weight-set-1').props.value).toBe('72.5');
    expect(view.getByTestId('set-reps-set-1').props.value).toBe('6');
    expect(mutateAsync).not.toHaveBeenCalled();
    await view.rerender(row(undefined));
    expect(view.queryByTestId('set-previous-set-1')).toBeNull();
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        setId: 'set-1',
        body: { status: 'COMPLETED', expectedRevision: 0, actualReps: 6, actualWeightKg: 72.5 },
      }),
    );
  });

  it('shows partial history without fabricated zeroes and hides history on saved sets', async () => {
    const hint = {
      setNumber: 1,
      setType: 'WORKING' as const,
      actualReps: null,
      actualWeightKg: 62.5,
    };
    const row = (status: 'PENDING' | 'COMPLETED') => (
      <IntlProvider locale="uk" messages={getMobileMessages('uk')}>
        <WorkoutSetRow
          workoutId="workout-1"
          set={{ ...set, status }}
          editable
          previousHint={hint}
        />
      </IntlProvider>
    );
    const view = await render(row('PENDING'));
    expect(view.getByText('Минулого разу: 62,5 кг')).toBeTruthy();
    await view.rerender(row('COMPLETED'));
    expect(view.queryByTestId('set-previous-set-1')).toBeNull();
  });

  it('validates input and submits actual reps with a decimal comma weight', async () => {
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.changeText(view.getByTestId('set-reps-set-1'), '6');
    await fireEvent.changeText(view.getByTestId('set-weight-set-1'), '72,5');
    await fireEvent.press(view.getByTestId('set-complete-set-1'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        setId: 'set-1',
        body: { status: 'COMPLETED', expectedRevision: 0, actualReps: 6, actualWeightKg: 72.5 },
      }),
    );
  });

  it('skips a set without submitting performance values', async () => {
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.press(view.getByTestId('set-skip-set-1'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        setId: 'set-1',
        body: { status: 'SKIPPED', expectedRevision: 0 },
      }),
    );
  });

  it('does not send mutations when the workout is not active', async () => {
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable={false} />);
    expect(view.queryByTestId('set-complete-set-1')).toBeNull();
    expect(view.queryByTestId('set-skip-set-1')).toBeNull();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('shows saved state and requires explicit edit before resubmitting', async () => {
    const completedSet = {
      ...set,
      status: 'COMPLETED',
      actualReps: 8,
      actualWeightKg: '60',
    } as typeof set;
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={completedSet} editable />);
    expect(view.getByText('✓ Збережено')).toBeTruthy();
    expect(view.queryByTestId('set-complete-set-1')).toBeNull();
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    expect(view.getByTestId('set-complete-set-1')).toBeTruthy();
  });

  it('uses an acknowledged response while the parent still has a pending set snapshot', async () => {
    mutateAsync.mockResolvedValue({
      ...set,
      status: 'COMPLETED',
      actualReps: 8,
      actualWeightKg: '60',
    });

    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.press(view.getByTestId('set-complete-set-1'));

    await waitFor(() => expect(view.getByText('✓ Збережено')).toBeTruthy());
    expect(view.getByText('Результат: 8 повт. · 60 кг')).toBeTruthy();
    expect(view.queryByTestId('set-complete-set-1')).toBeNull();
    expect(view.queryByTestId('set-skip-set-1')).toBeNull();
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('keeps a server-confirmed skip from being submitted twice with stale parent data', async () => {
    mutateAsync.mockResolvedValue({
      ...set,
      status: 'SKIPPED',
    });

    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.press(view.getByTestId('set-skip-set-1'));

    await waitFor(() => expect(view.getByText('✓ Пропущено')).toBeTruthy());
    expect(view.queryByTestId('set-skip-set-1')).toBeNull();
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('new canonical GET snapshot supersedes an older local completion receipt', async () => {
    mutateAsync.mockResolvedValue({
      ...set,
      status: 'COMPLETED',
      actualReps: 8,
      actualWeightKg: '60',
    });
    const view = await render(
      <WorkoutSetRow workoutId="workout-1" set={set} editable canonicalSnapshotAt={1} />,
    );
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(view.getByText('✓ Збережено')).toBeTruthy());

    // A new authoritative GET responds PENDING with the same updatedAt/revision.
    // Earlier local acknowledgement must not conceal this canonical response.
    await view.rerender(
      <WorkoutSetRow workoutId="workout-1" set={set} editable canonicalSnapshotAt={2} />,
    );
    await waitFor(() => expect(view.getByText('Очікує')).toBeTruthy());
    expect(view.queryByText('✓ Збережено')).toBeNull();
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('disables edits and does not resend a PATCH during reconciliation', async () => {
    const view = await render(
      <WorkoutSetRow workoutId="workout-1" set={set} editable reconciling />,
    );
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(true);
    expect(view.getByTestId('set-skip-set-1').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await fireEvent.press(view.getByTestId('set-skip-set-1'));
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('lost PATCH response blocks duplicate completion until canonical GET succeeds', async () => {
    const unknown = new WorkoutSetOutcomeUnknownError();
    unknown.readVersionAtFailure = 6;
    mutateAsync.mockRejectedValue(unknown);
    vi.mocked(useWorkoutSetMutation).mockReturnValue({
      mutateAsync,
      isPending: false,
      isError: true,
      error: unknown,
    } as unknown as ReturnType<typeof useWorkoutSetMutation>);

    const view = await render(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalSnapshotAt={100}
        canonicalReadVersion={5}
      />,
    );
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(view.getByTestId('set-uncertain-set-1')).toBeTruthy());
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await fireEvent.press(view.getByTestId('set-skip-set-1'));
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    // A different set's successful PATCH could update the shared cache timestamp.
    // It must NOT unlock the uncertain row without a verified read.
    await view.rerender(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalSnapshotAt={101}
        canonicalReadVersion={5}
      />,
    );
    expect(view.getByTestId('set-uncertain-set-1')).toBeTruthy();
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(true);
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    // A GET completed before the error was classified does not count.
    await view.rerender(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalSnapshotAt={102}
        canonicalReadVersion={6}
      />,
    );
    expect(view.getByTestId('set-uncertain-set-1')).toBeTruthy();
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    // Only a GET verified after the outcome became unknown can unlock writes.
    await view.rerender(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalSnapshotAt={103}
        canonicalReadVersion={7}
      />,
    );
    expect(view.queryByTestId('set-uncertain-set-1')).toBeNull();
    expect(view.getByText('Очікує')).toBeTruthy();
    expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(false);
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('does not lock if the lost response was already reconciled with an authoritative GET', async () => {
    const unknown = new WorkoutSetOutcomeUnknownError();
    unknown.canonicalStateVerified = true;
    mutateAsync.mockRejectedValue(unknown);
    vi.mocked(useWorkoutSetMutation).mockReturnValue({
      mutateAsync,
      isPending: false,
      isError: true,
      error: unknown,
    } as unknown as ReturnType<typeof useWorkoutSetMutation>);
    const view = await render(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalSnapshotAt={101}
        canonicalReadVersion={6}
      />,
    );
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(view.getByText(/Стан отримано із сервера/)).toBeTruthy());
    expect(view.queryByTestId('set-uncertain-set-1')).toBeNull();
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('rejects a second immediate completion while the first request is pending', async () => {
    let finish!: (value: { id: string }) => void;
    mutateAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await fireEvent.press(view.getByTestId('set-complete-set-1'));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    await act(async () => finish({ id: 'set-1' }));
  });
  it.each(['complete', 'skip'] as const)(
    'shows immediate pending feedback and disables both actions during %s',
    async (action) => {
      let finish: (value: typeof set) => void = () => undefined;
      mutateAsync.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
      await fireEvent.press(view.getByTestId(`set-${action}-set-1`));
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
      expect(view.getByTestId('set-status-set-1').props.children).toBe('Зберігаємо…');
      expect(view.getByTestId('set-reps-set-1').props.editable).toBe(false);
      expect(view.getByTestId('set-weight-set-1').props.editable).toBe(false);
      expect(view.getByTestId('set-complete-set-1').props.accessibilityState.disabled).toBe(true);
      expect(view.getByTestId('set-skip-set-1').props.accessibilityState.disabled).toBe(true);
      await fireEvent.press(view.getByTestId('set-complete-set-1'));
      await fireEvent.press(view.getByTestId('set-skip-set-1'));
      expect(mutateAsync).toHaveBeenCalledTimes(1);
      await act(async () =>
        finish({ ...set, status: action === 'complete' ? 'COMPLETED' : 'SKIPPED' }),
      );
      await waitFor(() =>
        expect(view.getByText(action === 'complete' ? '✓ Збережено' : '✓ Пропущено')).toBeTruthy(),
      );
    },
  );

  it('releases the local lock after invalid input without sending a write', async () => {
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={set} editable />);
    await fireEvent.changeText(view.getByTestId('set-reps-set-1'), '0');
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(view.getByTestId('set-reps-set-1').props.editable).toBe(true));
    expect(mutateAsync).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId('set-reps-set-1'), '8');
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  });
  it('emits rest only for a newly confirmed completion, not skip or an edited completed set', async () => {
    const onNewCompletion = vi.fn();
    const onWriteStart = vi.fn(() => true);
    const onWriteSettled = vi.fn();
    mutateAsync.mockResolvedValueOnce({ ...set, status: 'COMPLETED' });
    const view = await render(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        onNewCompletion={onNewCompletion}
        onWriteStart={onWriteStart}
        onWriteSettled={onWriteSettled}
      />,
    );
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(onWriteSettled).toHaveBeenCalledWith(set.id, null));
    expect(onNewCompletion).toHaveBeenCalledOnce();
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    mutateAsync.mockResolvedValueOnce({ ...set, status: 'COMPLETED' });
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(onWriteSettled).toHaveBeenCalledTimes(2));
    expect(onNewCompletion).toHaveBeenCalledOnce();
    await view.unmount();
    const skipped = await render(
      <WorkoutSetRow workoutId="workout-1" set={set} editable onNewCompletion={onNewCompletion} />,
    );
    mutateAsync.mockResolvedValueOnce({ ...set, status: 'SKIPPED' });
    await fireEvent.press(skipped.getByTestId('set-skip-set-1'));
    await waitFor(() => expect(skipped.getByText('✓ Пропущено')).toBeTruthy());
    expect(onNewCompletion).toHaveBeenCalledOnce();
  });

  it('reports a required canonical read after an ambiguous write and never starts rest', async () => {
    const unknown = new WorkoutSetOutcomeUnknownError();
    unknown.readVersionAtFailure = 6;
    mutateAsync.mockRejectedValueOnce(unknown);
    const onWriteSettled = vi.fn();
    const onNewCompletion = vi.fn();
    const view = await render(
      <WorkoutSetRow
        workoutId="workout-1"
        set={set}
        editable
        canonicalReadVersion={5}
        onWriteStart={() => true}
        onWriteSettled={onWriteSettled}
        onNewCompletion={onNewCompletion}
      />,
    );
    await fireEvent.press(view.getByTestId('set-complete-set-1'));
    await waitFor(() => expect(onWriteSettled).toHaveBeenCalledWith(set.id, 6));
    expect(onNewCompletion).not.toHaveBeenCalled();
  });
  it('cancels editing without a write and restores the acknowledged values on reopening', async () => {
    const completed = {
      ...set,
      status: 'COMPLETED',
      actualReps: 8,
      actualWeightKg: '60',
    } as typeof set;
    const view = await render(<WorkoutSetRow workoutId="workout-1" set={completed} editable />);
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    await fireEvent.changeText(view.getByTestId('set-reps-set-1'), '12');
    await fireEvent.changeText(view.getByTestId('set-weight-set-1'), '75');
    await fireEvent.press(view.getByTestId('set-edit-cancel-set-1'));
    expect(view.getByText('Результат: 8 повт. · 60 кг')).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('set-edit-set-1'));
    expect(view.getByTestId('set-reps-set-1').props.value).toBe('8');
    expect(view.getByTestId('set-weight-set-1').props.value).toBe('60');
  });
});
