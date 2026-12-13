import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuth } from '@/features/auth';
import { useAccountQuery } from '@/features/profile';
import { useProgramAssignments } from '@/features/programs/model/program-assignments-query';
import { useWorkoutSummary } from '@/features/progress/model/workout-summary-query';
import { useWorkoutsQuery } from '@/features/workouts/model/workouts-query';
import { IntlProvider } from 'react-intl';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';
import { useEffect } from 'react';
import {
  RestTimerProvider,
  useRestTimerStore,
} from '@/features/workouts/model/rest-timer-provider';
import { HomeScreen } from '@/screens/home/ui/home-screen';

const push = vi.hoisted(() => vi.fn());
vi.mock('@/features/workouts/lib/use-rest-feedback', () => ({
  useRestFeedback: () => () => undefined,
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/features/auth', () => ({ useAuth: vi.fn() }));
vi.mock('@/features/profile', async (original) => ({
  ...(await original<typeof import('@/features/profile')>()),
  useAccountQuery: vi.fn(),
}));
vi.mock('@/features/programs/model/program-assignments-query', () => ({
  useProgramAssignments: vi.fn(),
}));
vi.mock('@/features/progress/model/workout-summary-query', () => ({
  useWorkoutSummary: vi.fn(),
}));
vi.mock('@/features/workouts/model/workouts-query', () => ({
  useWorkoutsQuery: vi.fn(),
}));

const getMeasurements = vi.fn();
const refetchWorkouts = vi.fn();
const refetchSummary = vi.fn();
const refetchPrograms = vi.fn();

function setAccount(role: 'ATHLETE' | 'TRAINER') {
  vi.mocked(useAuth).mockReturnValue({
    signOut: vi.fn(),
    getScopedApi: () => ({ GET: getMeasurements }),
    capabilities: { athlete: role === 'ATHLETE', trainer: role === 'TRAINER', admin: false },
    account: {
      id: 'account-1',
      role,
      profile: { displayName: 'Олена' },
    },
  } as unknown as ReturnType<typeof useAuth>);
}

function prepareAthlete() {
  setAccount('ATHLETE');
  vi.mocked(useWorkoutSummary).mockReturnValue({
    data: { workoutCount: 2 },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: refetchSummary,
  } as unknown as ReturnType<typeof useWorkoutSummary>);
  vi.mocked(useProgramAssignments).mockReturnValue({
    data: { pages: [{ data: [], meta: { total: 23 } }] },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: refetchPrograms,
  } as unknown as ReturnType<typeof useProgramAssignments>);
  vi.mocked(useWorkoutsQuery).mockReturnValue({
    data: {
      pages: [{ data: [{ id: 'workout-1', title: 'Тренування A', status: 'PLANNED' }] }],
    },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: refetchWorkouts,
  } as unknown as ReturnType<typeof useWorkoutsQuery>);
}

function SeedWorkout() {
  const store = useRestTimerStore();
  useEffect(() => {
    store.getState().selectWorkout('resume-1', 90);
    const scope = store.getState().timer!.scope;
    store.getState().start(scope, Date.now());
  }, [store]);
  return null;
}

function renderHome(active = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['account', 'me', 'account-1'], { id: 'account-1' });
  return render(
    <QueryClientProvider client={queryClient}>
      <IntlProvider locale="uk" messages={getMobileMessages('uk')}>
        <RestTimerProvider
          accountId={active ? 'account-1' : null}
          defaultDuration={90}
          feedback={{ sound: false, vibration: false }}
        >
          {active ? <SeedWorkout /> : null}
          <HomeScreen />
        </RestTimerProvider>
      </IntlProvider>
    </QueryClientProvider>,
  );
}

describe('HomeScreen real athlete dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const profileQuery = { data: undefined } as ReturnType<typeof useAccountQuery>;
    vi.mocked(useAccountQuery).mockReturnValue(profileQuery);
    getMeasurements.mockImplementation(async (path: string) => ({
      response: { status: 200 },
      data: path.endsWith('/statistics')
        ? {
            metric: 'weightKg',
            unit: 'kg',
            range: '30d',
            asOf: '2026-10-01T12:00:00Z',
            series: [],
            latest: null,
            changes: {},
          }
        : { data: [], meta: { total: 0, skip: 0, take: 3, totalPages: 0 } },
    }));
    prepareAthlete();
  });

  it('renders API-derived totals and routes to an individual workout', async () => {
    const view = await renderHome();
    expect(useWorkoutSummary).toHaveBeenCalledWith('7d');
    expect(view.getByText('2')).toBeTruthy();
    expect(view.getByText('23')).toBeTruthy();
    expect(view.getByText('Тренування A')).toBeTruthy();
    await fireEvent.press(view.getByRole('button', { name: 'Відкрити тренування Тренування A' }));
    expect(push).toHaveBeenCalledWith({
      pathname: '/workouts/[id]',
      params: { id: 'workout-1' },
    });
    await fireEvent.press(view.getByTestId('home-create-workout'));
    expect(push).toHaveBeenCalledWith('/workouts/new');
  });

  it('opens the journal for an athlete with no measurements', async () => {
    const view = await renderHome();
    expect(await view.findByText('Ще немає замірів.')).toBeTruthy();
    await fireEvent.press(view.getByTestId('home-measurement-journal'));
    expect(push).toHaveBeenCalledWith('/profile/measurements');
  });

  it('shows the local active workout shortcut and countdown on Home', async () => {
    const view = await renderHome(true);
    await waitFor(() => expect(view.getByTestId('active-workout-resume')).toBeTruthy());
    expect(view.getByTestId('active-workout-countdown')).toBeTruthy();
    await fireEvent.press(view.getByTestId('active-workout-resume'));
    expect(push).toHaveBeenCalledWith({ pathname: '/workouts/[id]', params: { id: 'resume-1' } });
  });

  it('does not invoke athlete-only API queries or actions for trainers', async () => {
    setAccount('TRAINER');
    const view = await renderHome(true);
    expect(view.queryByTestId('active-workout-resume')).toBeNull();
    expect(useWorkoutsQuery).not.toHaveBeenCalled();
    expect(useProgramAssignments).not.toHaveBeenCalled();
    expect(useWorkoutSummary).not.toHaveBeenCalled();
    expect(view.queryByTestId('home-create-workout')).toBeNull();
    expect(view.queryByTestId('home-progress')).toBeNull();
    expect(view.queryByTestId('home-measurements')).toBeNull();
    expect(getMeasurements).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('home-profile'));
    expect(push).toHaveBeenCalledWith('/profile');
  });

  it('exposes an accessible retry after a failed workout read', async () => {
    vi.mocked(useWorkoutsQuery).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error('Помилка API'),
      isFetching: false,
      refetch: refetchWorkouts,
    } as unknown as ReturnType<typeof useWorkoutsQuery>);
    const view = await renderHome();
    expect(view.getByText('Помилка API')).toBeTruthy();
    await fireEvent.press(view.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(refetchWorkouts).toHaveBeenCalledOnce();
    expect(view.queryByText('Тренування A')).toBeNull();
  });

  it('shows empty workout state without inventing history', async () => {
    vi.mocked(useWorkoutsQuery).mockReturnValue({
      data: { pages: [{ data: [] }] },
      isPending: false,
      isError: false,
      isFetching: false,
      refetch: refetchWorkouts,
    } as unknown as ReturnType<typeof useWorkoutsQuery>);
    const view = await renderHome();
    expect(view.getByText('Тренувань ще немає. Створіть перше!')).toBeTruthy();
  });
});
