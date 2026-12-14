import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor, fireEvent, render as nativeRender } from '@testing-library/react-native';
import { useEffect, type PropsWithChildren } from 'react';
import { RestTimerProvider } from '@/features/workouts/model/rest-timer-provider';
import { Alert, Share } from 'react-native';
import { QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';
import { IntlProvider } from 'react-intl';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';

import {
  useWorkoutDetailsQuery,
  useWorkoutTransition,
} from '@/features/workouts/model/workout-details-query';
import { useCancelWorkout, useUpdateWorkoutTitle } from '@/features/workouts/model/workout-edit';
import { usePreviousSetHints } from '@/features/workouts/model/previous-set-hints-query';
import { WorkoutSetRow } from '@/screens/workouts/ui/workout-set-row';
import { WorkoutDetailsScreen } from '@/screens/workouts/ui/workout-details-screen';

const push = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({
  useRouter: () => ({ push }),
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
}));

const api = vi.hoisted(() => ({ GET: vi.fn(), signOut: vi.fn(), copy: vi.fn(), save: vi.fn() }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'athlete-a' },
    capabilities: { athlete: true, trainer: false, admin: false },
    getScopedApi: () => api,
    signOut: api.signOut,
  }),
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: api.copy }));
vi.mock('@/shared/lib/save-export', () => ({ saveExport: api.save }));
const client = createMobileQueryClient();
const ownerKey = accountQueryKeys.me('athlete-a');

function Wrapper({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={client}>
      <RestTimerProvider
        accountId="athlete-a"
        defaultDuration={120}
        feedback={{ sound: true, vibration: true }}
      >
        <IntlProvider locale="uk" messages={getMobileMessages('uk')}>
          {children}
        </IntlProvider>
      </RestTimerProvider>
    </QueryClientProvider>
  );
}
const render = (element: React.ReactElement) => nativeRender(element, { wrapper: Wrapper });

vi.mock('@/features/workouts/model/workout-details-query', () => ({
  useWorkoutDetailsQuery: vi.fn(),
  useWorkoutTransition: vi.fn(),
}));
vi.mock('@/features/workouts/model/previous-set-hints-query', () => ({
  usePreviousSetHints: vi.fn(() => new Map()),
}));
vi.mock('@/screens/workouts/ui/workout-set-row', () => ({
  WorkoutSetRow: vi.fn(() => null),
}));
vi.mock('@/features/workouts/model/workout-edit', () => ({
  useCancelWorkout: vi.fn(),
  useUpdateWorkoutTitle: vi.fn(),
}));

const keepAwake = vi.hoisted(() => vi.fn());
vi.mock('@/features/workouts/lib/use-workout-keep-awake', () => ({
  useWorkoutKeepAwake: keepAwake,
}));

const notify = vi.hoisted(() => vi.fn());
vi.mock('@/features/workouts/lib/use-rest-feedback', () => ({ useRestFeedback: () => notify }));

const collapsePreference = vi.hoisted(() => ({ enabled: false }));
const confirmationPreference = vi.hoisted(() => ({ enabled: false }));
const shouldAutoStartRestTimer = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/features/app-settings/model/app-settings-context', () => ({
  useAppSettings: (select: (state: unknown) => unknown) =>
    select({
      shouldAutoStartRestTimer,
      settings: {
        accountId: 'athlete-a',
        restDuration: 120,
        restSound: true,
        restVibration: true,
        keepWorkoutScreenAwake: true,
        autoCollapseExercises: collapsePreference.enabled,
        confirmWorkoutCompletion: confirmationPreference.enabled,
      },
    }),
}));

const refetch = vi.fn();
const currentSnapshot = vi.fn(() => true);
const mutate = vi.fn();
const mutateTitle = vi.fn();
const mutateCancel = vi.fn();

function prepareWorkout(
  status: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED',
  setStatus: 'PENDING' | 'COMPLETED' | 'SKIPPED' = 'COMPLETED',
) {
  vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
    data: {
      id: 'workout-123',
      title: 'Тренування A',
      athleteId: 'athlete-a',
      status,
      notes: null,
      exercises:
        status === 'IN_PROGRESS'
          ? [
              {
                id: 'exercise-1',
                exerciseNameSnapshot: 'Bench press',
                sets: [{ id: 'set-1', status: setStatus }],
              },
            ]
          : [],
    },
    isPending: false,
    isError: false,
    canonicalReadVersion: 5,
    dataUpdatedAt: 100,
    captureEditGuard: () => currentSnapshot,
    captureCompletionGuard: () => currentSnapshot,
    refetch,
    error: null,
  } as unknown as ReturnType<typeof useWorkoutDetailsQuery>);

  vi.mocked(useWorkoutTransition).mockReturnValue({
    mutate,
    limited: false,
    needsRead: false,
    failure: null,
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof useWorkoutTransition>);

  vi.mocked(useUpdateWorkoutTitle).mockReturnValue({
    mutate: mutateTitle,
    isPending: false,
    limited: false,
    needsRead: false,
    failure: null,
  });
  vi.mocked(useCancelWorkout).mockReturnValue({
    mutate: mutateCancel,
    isPending: false,
    limited: false,
    needsRead: false,
    failure: null,
  });
}

beforeEach(() => {
  confirmationPreference.enabled = false;
  currentSnapshot.mockReset().mockReturnValue(true);
  onlineManager.setOnline(true);
  focusManager.setFocused(true);
});
afterEach(() => {
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
});

describe('WorkoutDetailsScreen (real React Native renderer)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.clear();
    client.setQueryData(ownerKey, { id: 'athlete-a' });
    vi.mocked(usePreviousSetHints).mockReturnValue(new Map());
    collapsePreference.enabled = false;
  });

  it('shows the comparison only on a settled completed workout owned by the athlete', async () => {
    prepareWorkout('IN_PROGRESS');
    const query = vi.mocked(useWorkoutDetailsQuery);
    const current = query('workout-123');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('workout-comparison')).toBeNull();
    const data = { ...current.data!, status: 'COMPLETED' as const };
    query.mockReturnValue({ ...current, data } as typeof current);
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByText('План і результат')).toBeTruthy();
    expect(vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0].showComparison).toBe(true);
    query.mockReturnValue({ ...current, data, isFetching: true } as typeof current);
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('workout-comparison')).toBeNull();
    for (const patch of [
      { athleteId: 'other' },
      { id: 'other' },
      { status: 'CANCELLED' as const },
    ]) {
      query.mockReturnValue({ ...current, data: { ...data, ...patch } } as typeof current);
      await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
      expect(view.queryByTestId('workout-comparison')).toBeNull();
      expect(vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0].showComparison).toBe(false);
    }
    expect(api.GET).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('shows a review by preference, permits cancellation and submits only once after explicit confirmation', async () => {
    confirmationPreference.enabled = true;
    prepareWorkout('IN_PROGRESS');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(view.getByTestId('workout-completion-review')).toBeTruthy();
    expect(view.getByText(/1 виконано · 0 пропущено/)).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('workout-cancel-completion'));
    expect(view.queryByTestId('workout-completion-review')).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('workout-status-action'));
    await fireEvent.press(view.getByTestId('workout-confirm-completion'));
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      'complete',
      expect.objectContaining({ onSettled: expect.any(Function) }),
    );
  });

  it('invalidates review on a newer canonical snapshot and rejects stale cache consent', async () => {
    confirmationPreference.enabled = true;
    prepareWorkout('IN_PROGRESS');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
      ...vi.mocked(useWorkoutDetailsQuery)('workout-123'),
      canonicalReadVersion: 6,
    });
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('workout-completion-review')).toBeNull();
    await fireEvent.press(view.getByTestId('workout-status-action'));
    currentSnapshot.mockReturnValue(false);
    await fireEvent.press(view.getByTestId('workout-confirm-completion'));
    expect(mutate).not.toHaveBeenCalled();
    expect(view.queryByTestId('workout-completion-review')).toBeNull();
  });

  it('invalidates review on background and network loss, without automatic submission', async () => {
    confirmationPreference.enabled = true;
    prepareWorkout('IN_PROGRESS');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(view.getByTestId('workout-completion-review')).toBeTruthy();
    await act(async () => focusManager.setFocused(false));
    expect(view.queryByTestId('workout-completion-review')).toBeNull();
    await act(async () => focusManager.setFocused(true));
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(view.getByTestId('workout-completion-review')).toBeTruthy();
    await act(async () => onlineManager.setOnline(false));
    expect(view.queryByTestId('workout-completion-review')).toBeNull();
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    await act(async () => onlineManager.setOnline(true));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('blocks finishing with an open saved-set editor regardless of confirmation preference', async () => {
    prepareWorkout('IN_PROGRESS');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const row = () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];
    await act(async () => {
      expect(row().onEditStart?.('set-1')).toBe(true);
    });
    expect(view.getByTestId('workout-edit-blocked')).toBeTruthy();
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).not.toHaveBeenCalled();
    confirmationPreference.enabled = true;
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    await act(async () => row().onEditEnd?.('set-1'));
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(view.getByTestId('workout-completion-review')).toBeTruthy();
    await act(async () => {
      expect(row().onEditStart?.('set-1')).toBe(true);
    });
    expect(view.queryByTestId('workout-completion-review')).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('does not bypass cache validation even with confirmation disabled', async () => {
    prepareWorkout('IN_PROGRESS');
    currentSnapshot.mockReturnValue(false);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('passes only matching strength history to pending rows', async () => {
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const snapshot = vi.mocked(useWorkoutDetailsQuery)('workout-123');
    if (!snapshot.data) throw new Error('Missing fixture workout');
    const workout = snapshot.data;
    const source = workout.exercises[0]!;
    const exerciseId = '11111111-1111-4111-8111-111111111111';
    const hint = { setNumber: 1, setType: 'WORKING' as const, actualReps: 8, actualWeightKg: 60 };
    const pending = { ...source.sets[0]!, setNumber: 1, setType: 'WORKING' as const };
    vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
      ...snapshot,
      data: {
        ...workout,
        exercises: [
          {
            ...source,
            exerciseId,
            exerciseTypeSnapshot: 'STRENGTH',
            sets: [
              pending,
              { ...pending, id: 'warmup', setType: 'WARMUP' },
              { ...pending, id: 'saved', status: 'COMPLETED' },
            ],
          },
          {
            ...source,
            id: 'cardio-exercise',
            exerciseId,
            exerciseTypeSnapshot: 'CARDIO',
            sets: [{ ...pending, id: 'cardio-set' }],
          },
        ],
      },
    });
    vi.mocked(usePreviousSetHints).mockReturnValue(
      new Map([
        [
          exerciseId,
          {
            exerciseId,
            workoutCompletedAt: '2026-11-24T12:00:00.000Z',
            sets: [hint],
          },
        ],
      ]),
    );
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const row = (id: string) =>
      vi
        .mocked(WorkoutSetRow)
        .mock.calls.filter(([props]) => props.set.id === id)
        .at(-1)?.[0];
    expect(row('set-1')?.previousHint).toEqual(hint);
    for (const id of ['warmup', 'saved', 'cardio-set'])
      expect(row(id)?.previousHint).toBeUndefined();
    vi.mocked(usePreviousSetHints).mockReturnValue(new Map());
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(row('set-1')?.previousHint).toBeUndefined();
  });

  it('collapses only after the final set write settles and preserves manual expansion', async () => {
    collapsePreference.enabled = true;
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('exercise-toggle-exercise-1')).toBeNull();
    const row = () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];
    await act(async () => {
      expect(row().onWriteStart?.('set-1')).toBe(true);
    });
    prepareWorkout('IN_PROGRESS', 'COMPLETED');
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    const toggle = () => view.getByTestId('exercise-toggle-exercise-1');
    expect(toggle().props.accessibilityState.expanded).toBe(true);
    await act(async () => row().onWriteSettled?.('set-1', null));
    expect(toggle().props.accessibilityState.expanded).toBe(false);
    expect(view.getByText('1 виконано · 0 пропущено / 1')).toBeTruthy();
    await fireEvent.press(toggle());
    expect(toggle().props.accessibilityState.expanded).toBe(true);
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(toggle().props.accessibilityState.expanded).toBe(true);
    collapsePreference.enabled = false;
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('exercise-toggle-exercise-1')).toBeNull();
    expect(view.getByTestId('exercise-sets-exercise-1').props.accessibilityElementsHidden).toBe(
      false,
    );
  });

  it('waits for canonical verification after ambiguous final set write', async () => {
    collapsePreference.enabled = true;
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const row = () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];
    await act(async () => {
      expect(row().onWriteStart?.('set-1')).toBe(true);
    });
    await act(async () => row().onWriteSettled?.('set-1', 5));
    prepareWorkout('IN_PROGRESS', 'COMPLETED');
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('exercise-toggle-exercise-1').props.accessibilityState.expanded).toBe(
      true,
    );
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
      ...vi.mocked(useWorkoutDetailsQuery)('workout-123'),
      canonicalReadVersion: 6,
    });
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('exercise-toggle-exercise-1').props.accessibilityState.expanded).toBe(
      false,
    );
  });

  it('collapses all-skipped exercise without unlocking workout completion', async () => {
    collapsePreference.enabled = true;
    prepareWorkout('IN_PROGRESS', 'SKIPPED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('exercise-toggle-exercise-1').props.accessibilityState.expanded).toBe(
      false,
    );
    expect(view.getByText('0 виконано · 1 пропущено / 1')).toBeTruthy();
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('requests keep-awake only for an in-progress workout with valid details', async () => {
    prepareWorkout('PLANNED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(keepAwake).toHaveBeenLastCalledWith(false);
    prepareWorkout('IN_PROGRESS');
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(keepAwake).toHaveBeenLastCalledWith(true);
    prepareWorkout('COMPLETED');
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(keepAwake).toHaveBeenLastCalledWith(false);
  });

  it('blocks a stale or offline start and invalidates the dispatch guard after blur', async () => {
    prepareWorkout('PLANNED');
    onlineManager.setOnline(false);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const start = () => view.getByTestId('workout-status-action');
    expect(start().props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(start());
    await act(async () => onlineManager.setOnline(true));
    currentSnapshot.mockReturnValue(false);
    await fireEvent.press(start());
    expect(mutate).not.toHaveBeenCalled();
    currentSnapshot.mockReturnValue(true);
    await fireEvent.press(start());
    await fireEvent.press(start());
    expect(mutate).toHaveBeenCalledOnce();
    const canSend = mutate.mock.calls[0]![1].canSend;
    expect(canSend()).toBe(true);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(canSend()).toBe(false);
  });
  it('localizes the status and start cooldown without exposing technical errors', async () => {
    prepareWorkout('PLANNED');
    const transition = vi.mocked(useWorkoutTransition);
    transition.mockReturnValue({
      ...transition('workout-123'),
      limited: true,
      isError: true,
      error: new Error('private'),
      failure: { code: 'throttled', seconds: 24 },
    } as ReturnType<typeof useWorkoutTransition>);
    const view = await render(
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutDetailsScreen id="workout-123" />
      </IntlProvider>,
    );
    expect(view.getByText('Planned')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Start workout', disabled: true })).toBeTruthy();
    expect(view.getByText(/Try again manually in 24 s/).props.accessibilityLiveRegion).toBe(
      'polite',
    );
    expect(view.queryByText('private')).toBeNull();
    expect(view.getByTestId('workout-cancel').props.accessibilityState.disabled).toBe(false);
  });
  it('starts a planned workout by pressing the native action button', async () => {
    prepareWorkout('PLANNED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);

    expect(view.getByText('Тренування A')).toBeTruthy();
    expect(view.getByText('Почати тренування')).toBeTruthy();

    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledWith(
      'start',
      expect.objectContaining({ onSettled: expect.any(Function) }),
    );
  });

  it('disables premature completion while sets remain pending or only skipped', async () => {
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const action = view.getByTestId('workout-status-action');
    expect(action.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(action);
    expect(mutate).not.toHaveBeenCalled();
    expect(view.getByText(/Для завершення потрібен/)).toBeTruthy();
  });

  it('shows a read-only checking state and blocks completion while refreshing canonical sets', async () => {
    prepareWorkout('IN_PROGRESS', 'COMPLETED');
    vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
      ...vi.mocked(useWorkoutDetailsQuery)('workout-123'),
      isFetching: true,
      isPending: false,
      isError: false,
    } as ReturnType<typeof useWorkoutDetailsQuery>);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('workout-reconciling')).toBeTruthy();
    const action = view.getByTestId('workout-status-action');
    expect(action.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(action);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('does not display cached completed sets after a failed canonical revalidation', async () => {
    prepareWorkout('IN_PROGRESS', 'COMPLETED');
    vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
      ...vi.mocked(useWorkoutDetailsQuery)('workout-123'),
      isFetching: false,
      isError: true,
      error: new Error('Не вдалося перевірити стан підходів.'),
    } as ReturnType<typeof useWorkoutDetailsQuery>);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByText('Не вдалося перевірити стан підходів.')).toBeTruthy();
    expect(view.queryByTestId('workout-status-action')).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps completion disabled when all sets are skipped', async () => {
    prepareWorkout('IN_PROGRESS', 'SKIPPED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByText(/0 виконано, 1 пропущено, 0 очікують/)).toBeTruthy();
    const action = view.getByTestId('workout-status-action');
    expect(action.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(action);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('ignores rapid duplicate completion presses before mutation settles', async () => {
    prepareWorkout('IN_PROGRESS', 'COMPLETED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByText(/1 виконано, 0 пропущено, 0 очікують/)).toBeTruthy();
    const action = view.getByTestId('workout-status-action');
    await fireEvent.press(action);
    await fireEvent.press(action);
    expect(mutate).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledWith(
      'complete',
      expect.objectContaining({ onSettled: expect.any(Function) }),
    );
  });

  it('blocks workout actions and other sets until the pending write settles and a newer canonical GET verifies uncertainty', async () => {
    prepareWorkout('IN_PROGRESS', 'COMPLETED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('workout-set-progress').props.accessibilityValue.now).toBe(100);
    const row = () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];

    await act(async () => {
      expect(row().onWriteStart?.('set-1')).toBe(true);
      expect(row().onWriteStart?.('another')).toBe(false);
    });
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    expect(view.getByTestId('workout-cancel').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).not.toHaveBeenCalled();
    await act(async () => row().onWriteSettled?.('set-1', 5));
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    expect(row().actionBlocked).toBe(true);
    await fireEvent.press(view.getByTestId('workout-verify-sets'));
    expect(refetch).toHaveBeenCalledOnce();

    vi.mocked(useWorkoutDetailsQuery).mockReturnValue({
      ...vi.mocked(useWorkoutDetailsQuery)('workout-123'),
      canonicalReadVersion: 6,
    });
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('workout-write-blocked')).toBeNull();
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(false);
  });

  it('does not offer set editing for an unrelated active workout', async () => {
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const query = vi.mocked(useWorkoutDetailsQuery);
    const active = query('workout-123');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const row = () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];
    expect(row().editable).toBe(true);
    for (const patch of [{ id: 'other' }, { athleteId: 'another-athlete' }]) {
      query.mockReturnValue({ ...active, data: { ...active.data!, ...patch } } as typeof active);
      await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
      expect(row().editable).toBe(false);
    }
  });

  it('keeps a read-only retry accessible after a failed set verification', async () => {
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const page = () => (
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutDetailsScreen id="workout-123" />
      </IntlProvider>
    );
    const view = await render(page());
    const row = vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];
    await act(async () => {
      row.onWriteStart?.('set-1');
      row.onWriteSettled?.('set-1', 5);
    });
    const query = vi.mocked(useWorkoutDetailsQuery);
    query.mockReturnValue({
      ...query('workout-123'),
      isError: true,
      error: new Error('private detail'),
    } as ReturnType<typeof useWorkoutDetailsQuery>);
    await view.rerender(page());
    expect(view.queryByText('private detail')).toBeNull();
    expect(view.getByText(/Could not check the workout/)).toBeTruthy();
    await act(async () => onlineManager.setOnline(false));
    expect(view.getByTestId('workout-verify-sets').props.accessibilityState.disabled).toBe(true);
    await act(async () => onlineManager.setOnline(true));
    await fireEvent.press(view.getByRole('button', { name: 'Check set results' }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('starts the rest timer on a new confirmed set event and leaves progress derived from server data', async () => {
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.getByTestId('workout-set-progress').props.accessibilityValue.now).toBe(0);
    expect(view.getByRole('button', { name: 'Старт' })).toBeTruthy();
    expect(view.getByText('02:00')).toBeTruthy();
    await act(async () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0].onNewCompletion?.());
    expect(view.getByRole('button', { name: 'Пауза' })).toBeTruthy();
    expect(view.getByTestId('workout-set-progress').props.accessibilityValue.now).toBe(0);
  });

  it('keeps the timer when the details screen unmounts and returns to the same workout', async () => {
    prepareWorkout('IN_PROGRESS');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100000);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByRole('button', { name: 'Старт' }));
    await view.rerender(<></>);
    clock.mockReturnValue(110000);
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByRole('button', { name: 'Пауза' }));
    expect(view.getByText('01:50')).toBeTruthy();
    clock.mockRestore();
  });

  it('does not auto-start when disabled and keeps the manual timer available', async () => {
    shouldAutoStartRestTimer.mockReturnValueOnce(false);
    prepareWorkout('IN_PROGRESS', 'PENDING');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await act(async () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0].onNewCompletion?.());
    expect(view.getByRole('button', { name: 'Старт' })).toBeTruthy();
    await fireEvent.press(view.getByRole('button', { name: 'Старт' }));
    expect(view.getByRole('button', { name: 'Пауза' })).toBeTruthy();
  });

  it('completes an active workout and hides actions for completed workouts', async () => {
    prepareWorkout('IN_PROGRESS');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);

    expect(view.getByText('Завершити тренування')).toBeTruthy();
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).toHaveBeenCalledWith(
      'complete',
      expect.objectContaining({ onSettled: expect.any(Function) }),
    );

    prepareWorkout('COMPLETED');
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('workout-status-action')).toBeNull();
  });
});

describe('WorkoutDetailsScreen editing and cancellation (native)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it.each(['refresh', 'offline', 'blur'] as const)(
    'discards a cancellation confirmation after %s',
    async (reason) => {
      prepareWorkout('PLANNED');
      const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const view = await render(<WorkoutDetailsScreen id="workout-123" />);
      await fireEvent.press(view.getByTestId('workout-cancel'));
      await act(async () => {
        if (reason === 'refresh') currentSnapshot.mockReturnValue(false);
        if (reason === 'offline') {
          onlineManager.setOnline(false);
          onlineManager.setOnline(true);
        }
        if (reason === 'blur') {
          focusManager.setFocused(false);
          focusManager.setFocused(true);
        }
        alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
      });
      expect(mutateCancel).not.toHaveBeenCalled();
      expect(view.getByTestId('workout-cancel').props.accessibilityState.disabled).toBe(false);
    },
  );

  it.each(['cancellation', 'completion'])(
    'offers only GET verification for an unconfirmed %s and keeps it available after read failure',
    async (action) => {
      prepareWorkout('IN_PROGRESS');
      const failure = { code: 'unconfirmed', seconds: 0 };
      if (action === 'cancellation') {
        const cancel = vi.mocked(useCancelWorkout);
        cancel.mockReturnValue({ ...cancel('workout-123'), needsRead: true, failure } as ReturnType<
          typeof useCancelWorkout
        >);
      } else {
        const transition = vi.mocked(useWorkoutTransition);
        transition.mockReturnValue({
          ...transition('workout-123'),
          needsRead: true,
          failure,
        } as ReturnType<typeof useWorkoutTransition>);
      }
      const page = (
        <IntlProvider locale="en" messages={getMobileMessages('en')}>
          <WorkoutDetailsScreen id="workout-123" />
        </IntlProvider>
      );
      const view = await render(page);
      expect(view.getByText(/The change is unconfirmed/).props.accessibilityRole).toBe('alert');
      expect(view.getByTestId('workout-cancel').props.accessibilityState.disabled).toBe(true);
      expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(
        true,
      );
      expect(vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0].onWriteStart?.('set-1')).toBe(false);
      await fireEvent.press(view.getByRole('button', { name: 'Check workout status' }));
      expect(refetch).toHaveBeenCalledOnce();
      const query = vi.mocked(useWorkoutDetailsQuery);
      query.mockReturnValue({
        ...query('workout-123'),
        isError: true,
        error: new Error('private detail'),
      } as ReturnType<typeof useWorkoutDetailsQuery>);
      await view.rerender(
        <IntlProvider locale="en" messages={getMobileMessages('en')}>
          <WorkoutDetailsScreen id="workout-123" />
        </IntlProvider>,
      );
      expect(view.getByText(/Could not check the workout/)).toBeTruthy();
      expect(view.queryByText('private detail')).toBeNull();
      await fireEvent.press(view.getByTestId('workout-verify-edit'));
      expect(refetch).toHaveBeenCalledTimes(2);
      expect(mutateCancel).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
    },
  );

  it('localizes title validation, rate limits and destructive confirmation, keeping the input editable', async () => {
    prepareWorkout('PLANNED');
    const rename = vi.mocked(useUpdateWorkoutTitle);
    rename.mockReturnValue({
      ...rename('workout-123'),
      limited: true,
      failure: { code: 'throttled', seconds: 30 },
    } as ReturnType<typeof useUpdateWorkoutTitle>);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = await render(
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <WorkoutDetailsScreen id="workout-123" />
      </IntlProvider>,
    );
    const input = view.getByLabelText('New workout title');
    await fireEvent.changeText(input, 'A');
    expect(view.getByText('Use 2–120 characters for the title.')).toBeTruthy();
    await fireEvent.changeText(input, 'Back');
    expect(view.getByText(/Try again manually in 30 s/).props.accessibilityLiveRegion).toBe(
      'polite',
    );
    expect(view.getByRole('button', { name: 'Save title', disabled: true })).toBeTruthy();
    expect(mutateTitle).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('workout-cancel'));
    expect(alert.mock.calls[0]?.slice(0, 2)).toEqual([
      'Cancel workout?',
      'This action cannot be undone.',
    ]);
    expect(alert.mock.calls[0]?.[2]?.[1]).toMatchObject({
      text: 'Cancel workout',
      style: 'destructive',
    });
  });

  it('retains typed text offline and never sends on reconnect', async () => {
    prepareWorkout('PLANNED');
    onlineManager.setOnline(false);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.changeText(view.getByTestId('workout-title-edit'), 'Нова назва');
    expect(view.getByRole('button', { name: 'Зберегти назву', disabled: true })).toBeTruthy();
    expect(view.getByTestId('workout-cancel').props.accessibilityState.disabled).toBe(true);
    await act(async () => onlineManager.setOnline(true));
    expect(view.getByTestId('workout-title-edit').props.value).toBe('Нова назва');
    expect(view.getByRole('button', { name: 'Зберегти назву', disabled: false })).toBeTruthy();
    expect(mutateTitle).not.toHaveBeenCalled();
    expect(mutateCancel).not.toHaveBeenCalled();
  });

  it('edits only a planned workout and passes a trimmed title to the mutation', async () => {
    prepareWorkout('PLANNED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);

    expect(view.getByRole('button', { name: 'Зберегти назву', disabled: true })).toBeTruthy();
    await fireEvent.changeText(view.getByTestId('workout-title-edit'), '  Нова назва  ');
    await fireEvent.press(view.getByRole('button', { name: 'Зберегти назву' }));
    expect(mutateTitle).toHaveBeenCalledWith(
      'Нова назва',
      expect.objectContaining({ onSettled: expect.any(Function) }),
    );
  });

  it('requires native confirmation, ignores duplicate cancellation presses', async () => {
    prepareWorkout('IN_PROGRESS');
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);

    expect(view.queryByTestId('workout-title-edit')).toBeNull();
    await fireEvent.press(view.getByTestId('workout-cancel'));
    await fireEvent.press(view.getByTestId('workout-cancel'));
    expect(alert).toHaveBeenCalledOnce();
    expect(mutateCancel).not.toHaveBeenCalled();

    const buttons = alert.mock.calls[0]?.[2];
    expect(buttons?.[1]?.style).toBe('destructive');
    buttons?.[1]?.onPress?.();
    expect(mutateCancel).toHaveBeenCalledOnce();
  });

  it('releases the action lock when cancellation is dismissed and keeps set writes blocked during transitions', async () => {
    prepareWorkout('IN_PROGRESS');
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    const row = () => vi.mocked(WorkoutSetRow).mock.calls.at(-1)![0];
    await fireEvent.press(view.getByTestId('workout-cancel'));
    expect(row().actionBlocked).toBe(true);
    expect(row().onWriteStart?.('set-1')).toBe(false);
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
    expect(mutateCancel).not.toHaveBeenCalled();
    expect(row().actionBlocked).toBe(false);
    await fireEvent.press(view.getByTestId('workout-status-action'));
    expect(mutate).toHaveBeenCalledOnce();
    expect(row().onWriteStart?.('set-1')).toBe(false);
    await act(async () => mutate.mock.calls[0]?.[1]?.onSettled?.());
    expect(row().actionBlocked).toBe(false);
    await act(async () => {
      expect(row().onWriteStart?.('set-1')).toBe(true);
    });
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(true);
    await act(async () => row().onWriteSettled?.('set-1', null));
    expect(view.getByTestId('workout-status-action').props.accessibilityState.disabled).toBe(false);
  });

  it('never offers editing or cancellation for completed workouts', async () => {
    prepareWorkout('COMPLETED');
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);

    expect(view.queryByTestId('workout-title-edit')).toBeNull();
    expect(view.queryByTestId('workout-cancel')).toBeNull();
    expect(view.queryByTestId('workout-status-action')).toBeNull();
  });
});

describe('single workout export', () => {
  const data = {
    schemaVersion: 1,
    text: 'Тренування: Жим',
    workout: { title: 'Жим', completedAt: null, exercises: [] },
  };
  const success = { response: { status: 200 }, data };
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(usePreviousSetHints).mockReturnValue(new Map());
    client.clear();
    client.setQueryData(ownerKey, { id: 'athlete-a' });
    api.GET.mockResolvedValue(success);
    api.copy.mockResolvedValue(true);
    prepareWorkout('COMPLETED');
  });
  it.each(['IN_PROGRESS', 'PLANNED'] as const)('does not offer results for %s', async (status) => {
    prepareWorkout(status);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByText('Експорт результатів')).toBeNull();
    expect(view.queryByTestId('workout-repeat')).toBeNull();
    expect(api.GET).not.toHaveBeenCalled();
  });
  it('navigates to the builder with only a workout id for the current athlete', async () => {
    prepareWorkout('IN_PROGRESS');
    const query = vi.mocked(useWorkoutDetailsQuery);
    const current = query('workout-123');
    const data = { ...current.data!, status: 'COMPLETED' as const };
    query.mockReturnValue({ ...current, data } as typeof current);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByText('Повторити тренування'));
    expect(push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/workouts/new',
      params: { repeatFrom: 'workout-123' },
    });
    expect(api.GET).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
    query.mockReturnValue({ ...current, data: { ...data, athleteId: 'other' } } as typeof current);
    await view.rerender(<WorkoutDetailsScreen id="workout-123" />);
    expect(view.queryByTestId('workout-repeat')).toBeNull();
  });
  it('requires an explicit preview, then copies, shares or saves only the exported payload', async () => {
    const share = vi
      .spyOn(Share, 'share')
      .mockResolvedValue({ activityType: undefined, action: Share.sharedAction });
    try {
      const view = await render(<WorkoutDetailsScreen id="workout-123" />);
      expect(api.GET).not.toHaveBeenCalled();
      await fireEvent.press(view.getByText('Експорт результатів'));
      expect(await view.findByText(data.text)).toBeTruthy();
      expect(api.GET).toHaveBeenCalledWith(
        '/v1/workouts/{id}/export',
        expect.objectContaining({
          params: { path: { id: 'workout-123' }, query: { locale: 'uk' } },
        }),
      );
      await fireEvent.press(view.getByText('Копіювати текст'));
      await waitFor(() => expect(api.copy).toHaveBeenCalledWith(data.text));
      expect(await view.findByText('Текст скопійовано.')).toBeTruthy();
      await fireEvent.press(view.getByText('Поділитися текстом'));
      expect(share).toHaveBeenCalledWith({ message: data.text });
      await fireEvent.press(view.getByText('Зберегти JSON'));
      await fireEvent.press(view.getByText('Зберегти TXT'));
      expect(JSON.parse(api.save.mock.calls[0]![0].content)).toEqual(data);
      expect(api.save.mock.calls[1]![0].content).toBe(data.text);
      await act(async () => focusManager.setFocused(false));
      expect(view.queryByText(data.text)).toBeNull();
    } finally {
      share.mockRestore();
    }
  });
  it.each([401, 403, 404])(
    'hides the workout after HTTP %i and only signs out on 401',
    async (status) => {
      api.GET.mockResolvedValueOnce({ response: { status } });
      const view = await render(<WorkoutDetailsScreen id="workout-123" />);
      await fireEvent.press(view.getByText('Експорт результатів'));
      expect(await view.findByText('Немає доступу до результатів цього тренування.')).toBeTruthy();
      expect(view.queryByText('Тренування A')).toBeNull();
      expect(api.signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    },
  );
  it.each(['cancel', 'session'])('ignores a late 401 after %s', async (kind) => {
    const pending = Promise.withResolvers<unknown>();
    api.GET.mockReturnValueOnce(pending.promise);
    const view = await render(<WorkoutDetailsScreen id="workout-123" />);
    await fireEvent.press(view.getByText('Експорт результатів'));
    if (kind === 'cancel') await fireEvent.press(view.getByText('Скасувати'));
    else {
      client.clear();
      client.setQueryData(ownerKey, { id: 'athlete-a' });
    }
    await act(async () => pending.resolve({ response: { status: 401 } }));
    expect(api.signOut).not.toHaveBeenCalled();
    expect(view.queryByText(data.text)).toBeNull();
  });
});
