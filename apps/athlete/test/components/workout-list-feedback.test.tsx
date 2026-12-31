import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import {
  workoutListQueryOptions,
  WorkoutListRequestError,
} from '@features/workouts/api/workouts-list-query';
import { WorkoutsList } from '@features/workouts/ui/workouts-list';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  clear: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: mocks.query,
  useQueryClient: () => ({ clear: mocks.clear }),
}));
vi.mock('@shared/api/client', () => ({ webApi: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('@features/workouts/ui/workout-history-export', () => ({
  WorkoutHistoryExport: () => null,
}));

afterEach(cleanup);

test('announces loading and retries the failed list request', () => {
  const refetch = vi.fn();
  mocks.query.mockReturnValue({ isPending: true, refetch });
  const view = render(<WorkoutsList owner="athlete" />);
  expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
  mocks.query.mockReturnValue({ isError: true, error: new WorkoutListRequestError(429), refetch });
  view.rerender(<WorkoutsList owner="athlete" />);
  expect(screen.getByRole('alert').textContent).toContain('errorRateLimited');
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(refetch).toHaveBeenCalledOnce();
});

test('preserves the empty state and hides data after a 401', () => {
  mocks.query.mockReturnValue({
    data: { workouts: [], total: 0, totalPages: 0 },
    refetch: vi.fn(),
  });
  const view = render(<WorkoutsList owner="athlete" />);
  expect(screen.getByText('emptyAll')).toBeTruthy();
  mocks.query.mockReturnValue({
    isError: true,
    error: new WorkoutListRequestError(401),
    refetch: vi.fn(),
  });
  view.rerender(<WorkoutsList owner="athlete" />);
  expect(view.container.textContent).toBe('');
  expect(mocks.clear).toHaveBeenCalled();
  expect(mocks.replace).toHaveBeenCalledWith('/login');
});

test.each([0, 1, 2])(
  'recovers stale journal page directly to the last available page (%i)',
  (pages) => {
    const refetch = vi.fn();
    const workouts = Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      title: 'Workout ' + i,
      status: 'COMPLETED',
      scheduledAt: null,
    }));
    mocks.query.mockReturnValue({ data: { workouts, total: 30, totalPages: 3 }, refetch });
    const view = render(<WorkoutsList owner="athlete" />);
    fireEvent.change(screen.getByLabelText('status'), { target: { value: 'COMPLETED' } });
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    mocks.query.mockReturnValue({
      data: { workouts: [], total: pages * 10, totalPages: pages },
      refetch,
    });
    view.rerender(<WorkoutsList owner="athlete" />);
    expect(screen.getByText('pageEmpty')).toBeTruthy();
    expect(screen.queryByText('emptyAll')).toBeNull();
    expect(screen.queryByText('emptyFilter')).toBeNull();
    expect((screen.getByRole('button', { name: 'next' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    expect(mocks.query.mock.lastCall?.[0].queryKey).toEqual(
      workoutListQueryOptions('COMPLETED', Math.max(1, pages)).queryKey,
    );
  },
);
