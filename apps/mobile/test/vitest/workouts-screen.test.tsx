import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { Locale } from '@ovranto/i18n';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';
import { IntlProvider } from 'react-intl';

import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { createMobileQueryClient, accountQueryKeys } from '@/shared/api/query-client';
import { useAuth } from '@/features/auth';
import { useWorkoutsQuery } from '@/features/workouts/model/workouts-query';
import { useEffect } from 'react';
import {
  RestTimerProvider,
  useRestTimerStore,
} from '@/features/workouts/model/rest-timer-provider';
import { WorkoutsScreen } from '@/screens/workouts/ui/workouts-screen';
import {
  MobileAccessDeniedError,
  MobileReadHttpError,
  MobileSessionExpiredError,
} from '@/shared/api/api-error-policy';

const push = vi.fn();
vi.mock('@/features/workouts/lib/use-rest-feedback', () => ({
  useRestFeedback: () => () => undefined,
}));
const fetchNextPage = vi.fn();
const refetch = vi.fn();

vi.mock('expo-router', () => ({
  useRouter: () => ({ push }),
  useFocusEffect: (fn: () => () => void) => useEffect(fn, [fn]),
}));
const save = vi.hoisted(() => vi.fn());
vi.mock('@/shared/lib/save-export', () => ({ saveExport: save }));
vi.mock('@/features/auth', () => ({ useAuth: vi.fn() }));
vi.mock('@/features/workouts/model/workouts-query', () => ({ useWorkoutsQuery: vi.fn() }));

type Query = ReturnType<typeof useWorkoutsQuery>;

function prepare(
  role: 'ATHLETE' | 'TRAINER',
  pageError = false,
  overrides: Record<string, unknown> = {},
) {
  vi.mocked(useAuth).mockReturnValue({
    account: { id: 'user-1', role },
    capabilities: { athlete: role === 'ATHLETE', trainer: role === 'TRAINER', admin: false },
  } as unknown as ReturnType<typeof useAuth>);

  vi.mocked(useWorkoutsQuery).mockReturnValue({
    data: {
      pages: [
        { data: [{ id: 'one', title: 'Силове', status: 'IN_PROGRESS', scheduledAt: null }] },
        { data: [{ id: 'one', title: 'Силове', status: 'IN_PROGRESS', scheduledAt: null }] },
      ],
    },
    isPending: false,
    isError: false,
    error: null,
    isFetching: false,
    isRefetching: false,
    hasNextPage: pageError,
    isFetchingNextPage: false,
    isFetchNextPageError: pageError,
    fetchNextPage,
    refetch,
    ...overrides,
  } as unknown as Query);
}

function screenFor(locale: Locale) {
  return render(
    <IntlProvider locale={locale} defaultLocale="uk" messages={getMobileMessages(locale)}>
      <RestTimerProvider
        accountId={null}
        defaultDuration={90}
        feedback={{ sound: false, vibration: false }}
      >
        <WorkoutsScreen />
      </RestTimerProvider>
    </IntlProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  prepare('ATHLETE');
});
afterEach(async () => {
  await cleanup();
});

describe('WorkoutsScreen native pagination and localized copy', () => {
  it('shows a localized continuation shortcut independently of the selected list filter', async () => {
    function SeedWorkout() {
      const store = useRestTimerStore();
      useEffect(() => store.getState().selectWorkout('active-outside-list', 90), [store]);
      return null;
    }
    const view = await render(
      <IntlProvider locale="en" messages={getMobileMessages('en')}>
        <RestTimerProvider
          accountId="user-1"
          defaultDuration={90}
          feedback={{ sound: false, vibration: false }}
        >
          <SeedWorkout />
          <WorkoutsScreen />
        </RestTimerProvider>
      </IntlProvider>,
    );
    await waitFor(() => expect(view.getByLabelText('Return to workout')).toBeTruthy());
    await fireEvent.press(view.getByTestId('workouts-filter-COMPLETED'));
    await fireEvent.press(view.getByTestId('active-workout-resume'));
    expect(push).toHaveBeenCalledWith({
      pathname: '/workouts/[id]',
      params: { id: 'active-outside-list' },
    });
  });

  it('retains create, status filters and refresh without duplicate rows', async () => {
    const view = await screenFor('uk');
    expect(view.getByText('Мої тренування')).toBeTruthy();
    expect(view.getAllByText('Силове')).toHaveLength(1);

    await fireEvent.press(view.getByTestId('workouts-create'));
    expect(push).toHaveBeenCalledWith('/workouts/new');
    await fireEvent.press(view.getByTestId('workouts-programs'));
    expect(push).toHaveBeenCalledWith('/programs');
    await fireEvent.press(view.getByTestId('workouts-calendar'));
    expect(push).toHaveBeenCalledWith('/workouts/calendar');

    await fireEvent.press(view.getByTestId('workouts-filter-COMPLETED'));
    expect(useWorkoutsQuery).toHaveBeenCalledWith('COMPLETED');

    await fireEvent.press(view.getByTestId('workouts-refresh'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('guards creation and supports manual retry after a failed page', async () => {
    prepare('TRAINER', true);
    const view = await screenFor('uk');

    expect(view.queryByTestId('workouts-create')).toBeNull();
    expect(view.queryByTestId('workouts-programs')).toBeNull();
    expect(view.queryByTestId('workouts-calendar')).toBeNull();
    expect(view.getByText('Помилка завантаження. Спробувати ще')).toBeTruthy();
    expect(fetchNextPage).not.toHaveBeenCalled();

    await fireEvent.press(view.getByTestId('workouts-load-more'));
    expect(fetchNextPage).toHaveBeenCalledOnce();
  });

  it('translates English status, filters, dates and accessible labels without rewriting workout titles', async () => {
    prepare('ATHLETE', false, {
      data: {
        pages: [
          {
            data: [
              {
                id: 'one',
                title: 'Жим лежачи',
                status: 'PLANNED',
                scheduledAt: '2026-11-21T10:00:00Z',
              },
              { id: 'two', title: 'День ніг', status: 'IN_PROGRESS', scheduledAt: null },
              { id: 'three', title: 'Присідання', status: 'COMPLETED', scheduledAt: null },
              { id: 'four', title: 'Станова тяга', status: 'CANCELLED', scheduledAt: null },
            ],
          },
        ],
      },
    });
    const view = await screenFor('en');
    expect(view.getByText('My workouts')).toBeTruthy();
    expect(view.getByText('Workout history and upcoming sessions')).toBeTruthy();
    expect(view.getByText('New workout')).toBeTruthy();
    expect(view.getByLabelText('Create workout')).toBeTruthy();
    for (const id of ['ALL', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']) {
      expect(view.getByTestId(`workouts-filter-${id}`)).toBeTruthy();
    }
    expect(view.getAllByText('Planned').length).toBeGreaterThan(1);
    expect(view.getAllByText('In progress').length).toBeGreaterThan(1);
    expect(view.getAllByText('Completed').length).toBeGreaterThan(1);
    expect(view.getAllByText('Cancelled').length).toBeGreaterThan(1);
    expect(view.getByText('Nov 21, 2026')).toBeTruthy();
    expect(view.getByText('Жим лежачи')).toBeTruthy();
    expect(view.getByLabelText('Open workout Жим лежачи')).toBeTruthy();

    await fireEvent.press(view.getByLabelText('Open workout Жим лежачи'));
    expect(push).toHaveBeenCalledWith({
      pathname: '/workouts/[id]',
      params: { id: 'one' },
    });
    expect(view.queryByText('Заплановано')).toBeNull();
  });

  it('preserves the selected status when switching locale', async () => {
    const view = await screenFor('en');
    await fireEvent.press(view.getByTestId('workouts-filter-COMPLETED'));
    expect(useWorkoutsQuery).toHaveBeenCalledWith('COMPLETED');
    await view.rerender(
      <IntlProvider locale="uk" defaultLocale="uk" messages={getMobileMessages('uk')}>
        <RestTimerProvider
          accountId={null}
          defaultDuration={90}
          feedback={{ sound: false, vibration: false }}
        >
          <WorkoutsScreen />
        </RestTimerProvider>
      </IntlProvider>,
    );
    expect(view.getByText('Мої тренування')).toBeTruthy();
    expect(view.getByTestId('workouts-filter-COMPLETED').props.accessibilityState.selected).toBe(
      true,
    );
    expect(useWorkoutsQuery).toHaveBeenCalledWith('COMPLETED');
  });

  it.each([
    [new MobileReadHttpError(429, 'SECRET_BACKEND_PAYLOAD'), 'Too many requests. Try again later.'],
    [
      new MobileReadHttpError(503, 'SECRET_BACKEND_PAYLOAD'),
      'The workout service is temporarily unavailable. Try again.',
    ],
    [new MobileAccessDeniedError(), 'You do not have permission to view these workouts.'],
    [new MobileSessionExpiredError(), 'Your session has expired. Sign in again.'],
    [new Error('SECRET_BACKEND_PAYLOAD'), 'Could not load your workouts. Try again.'],
  ])('shows safe localized error for %s', async (error, message) => {
    prepare('ATHLETE', false, { isError: true, isPending: false, error, data: undefined });
    const view = await screenFor('en');
    expect(view.getByText(message)).toBeTruthy();
    expect(view.queryByText('SECRET_BACKEND_PAYLOAD')).toBeNull();
  });

  it.each([
    new MobileAccessDeniedError(),
    new MobileSessionExpiredError(),
    new MobileReadHttpError(404, 'hidden'),
  ])('hides cached workouts and pagination after %s', async (error) => {
    prepare('ATHLETE', true, { isError: true, error });
    const view = await screenFor('en');
    expect(view.queryByText('Силове')).toBeNull();
    expect(view.queryByTestId('workouts-load-more')).toBeNull();
    expect(view.getByTestId('workouts-refresh')).toBeTruthy();
  });

  it('keeps cached rows for a temporary page failure before any denial', async () => {
    prepare('ATHLETE', true, { isError: true, error: new MobileReadHttpError(503, 'hidden') });
    const view = await screenFor('en');
    expect(view.getByText('Силове')).toBeTruthy();
    expect(view.getByTestId('workouts-load-more')).toBeTruthy();
  });

  it('translates loading, empty, page error and refresh actions without changing query behavior', async () => {
    prepare('ATHLETE', true, { isFetching: true, isFetchingNextPage: true, isPending: false });
    const view = await screenFor('en');
    expect(view.getByText('Loading next page…')).toBeTruthy();
    expect(view.getByText('Refreshing…')).toBeTruthy();
    expect(view.queryByText('Show more')).toBeNull();
    prepare('ATHLETE', false, { data: { pages: [] }, isPending: false, hasNextPage: false });
    await view.rerender(
      <IntlProvider locale="en" defaultLocale="uk" messages={getMobileMessages('en')}>
        <RestTimerProvider
          accountId={null}
          defaultDuration={90}
          feedback={{ sound: false, vibration: false }}
        >
          <WorkoutsScreen />
        </RestTimerProvider>
      </IntlProvider>,
    );
    expect(view.getByText('No workouts match this filter.')).toBeTruthy();
    expect(view.getByText('Refresh list')).toBeTruthy();
  });
});

describe('Completed workout history export', () => {
  const owner = '115c15a1-9a08-4817-bcca-0ec0111353cf';
  const key = accountQueryKeys.me(owner);
  const row = {
    id: '497b3ec6-8c52-4262-ba0a-123456789abc',
    title: 'Session',
    athleteId: owner,
    status: 'COMPLETED',
    completedAt: null,
    exercises: [],
  };
  const success = {
    response: { status: 200 },
    data: { data: [row], meta: { total: 1, totalPages: 1, take: 20, skip: 0 } },
  };
  const GET = vi.fn();
  const signOut = vi.fn();
  async function open(role: 'ATHLETE' | 'TRAINER' = 'ATHLETE') {
    prepare(role, false, { data: { pages: [{ data: [row] }] } });
    vi.mocked(useAuth).mockReturnValue({
      capabilities: { athlete: role === 'ATHLETE', trainer: role === 'TRAINER', admin: false },
      account: { id: owner },
      getScopedApi: () => ({ GET }),
      signOut,
    } as unknown as ReturnType<typeof useAuth>);
    const client = createMobileQueryClient();
    client.setQueryData(key, { id: owner });
    const view = await render(
      <QueryClientProvider client={client}>
        <IntlProvider locale="en" messages={getMobileMessages('en')}>
          <RestTimerProvider
            accountId={null}
            defaultDuration={90}
            feedback={{ sound: false, vibration: false }}
          >
            <WorkoutsScreen />
          </RestTimerProvider>
        </IntlProvider>
      </QueryClientProvider>,
    );
    expect(view.queryByText('Export CSV')).toBeNull();
    await fireEvent.press(view.getByTestId('workouts-filter-COMPLETED'));
    return { view, client };
  }
  afterEach(() => {
    onlineManager.setOnline(true);
  });
  it('only offers the export to an athlete', async () => {
    const { view } = await open('TRAINER');
    expect(view.queryByText('Export JSON')).toBeNull();
    expect(GET).not.toHaveBeenCalled();
  });
  it('requests fresh history on demand and leaves the list cache untouched', async () => {
    GET.mockResolvedValueOnce(success);
    const { view, client } = await open();
    expect(GET).not.toHaveBeenCalled();
    await fireEvent.press(view.getByText('Export CSV'));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].mimeType).toBe('text/csv');
    expect(client.getQueryCache().getAll()).toHaveLength(1);
  });
  it.each(['cancel', 'filter', 'replace session'] as const)(
    'discards a pending response on %s',
    async (action) => {
      const pending = Promise.withResolvers<unknown>();
      GET.mockReturnValueOnce(pending.promise);
      const { view, client } = await open();
      await fireEvent.press(view.getByText('Export JSON'));
      expect(view.getByText('Cancel export')).toBeTruthy();
      if (action === 'cancel') await fireEvent.press(view.getByText('Cancel export'));
      if (action === 'filter') await fireEvent.press(view.getByTestId('workouts-filter-ALL'));
      if (action === 'replace session') {
        client.removeQueries({ queryKey: key });
        client.setQueryData(key, { id: owner });
      } else expect(GET.mock.calls[0]![1].signal.aborted).toBe(true);
      await act(async () =>
        pending.resolve(action === 'replace session' ? { response: { status: 401 } } : success),
      );
      expect(save).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    },
  );
  it.each([401, 403, 429])('handles HTTP %i for the current account', async (status) => {
    GET.mockResolvedValueOnce({ response: { status } });
    const { view } = await open();
    await fireEvent.press(view.getByText('Export JSON'));
    if (status === 401) await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
    else {
      expect(
        await view.findByText(
          status === 403
            ? 'You do not have permission to view these workouts.'
            : 'Too many requests. Try again later.',
        ),
      ).toBeTruthy();
      expect(signOut).not.toHaveBeenCalled();
    }
    expect(save).not.toHaveBeenCalled();
  });
  it('skips offline export requests', async () => {
    const { view } = await open();
    onlineManager.setOnline(false);
    await fireEvent.press(view.getByText('Export JSON'));
    expect(await view.findByText('Connect to the internet to export workouts.')).toBeTruthy();
    expect(GET).not.toHaveBeenCalled();
  });
});
