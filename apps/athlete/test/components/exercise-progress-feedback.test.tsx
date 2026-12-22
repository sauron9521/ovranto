import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { ProgressError } from '@features/exercises/api/exercise-progress-query';
import { ExerciseProgress } from '@features/exercises/ui/exercise-progress';

const mocks = vi.hoisted(() => ({ useQuery: vi.fn(), authFailure: vi.fn() }));

vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: mocks.useQuery,
}));
vi.mock('@shared/api/client', () => ({ webApi: {} }));
vi.mock('@shared/api/use-auth-failure', () => ({ useAuthFailure: () => mocks.authFailure }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

afterEach(cleanup);

function setup(history: object, previous: object) {
  mocks.useQuery.mockImplementation(({ queryKey }: { queryKey: unknown[] }) =>
    queryKey.at(-1) === 'previous-sets' ? previous : history,
  );
  return render(<ExerciseProgress accountId="account" exerciseId="bench" />);
}

test('announces loading and retries only the failing history query', () => {
  const refetch = vi.fn();
  const previousRefetch = vi.fn();
  const view = setup({ isPending: true, refetch }, { isError: true, refetch: previousRefetch });
  expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'last' }));
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(previousRefetch).toHaveBeenCalledOnce();
  expect(refetch).not.toHaveBeenCalled();
  view.rerender(<ExerciseProgress accountId="account" exerciseId="bench" />);
});

test('uses safe rate-limit feedback and keeps previous-set retry independent', () => {
  const refetch = vi.fn();
  setup(
    { isError: true, error: new ProgressError(429), refetch },
    { isSuccess: true, data: { workoutCompletedAt: null, sets: [] } },
  );
  expect(screen.getByRole('alert').textContent).toContain('rate');
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(refetch).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'last' }));
  expect(screen.getByRole('status').textContent).toContain('noSets');
});

test('renders empty history and suppresses private content on authentication failure', () => {
  const history = { isSuccess: true, data: { daily: [], bestWeightKg: null } };
  const view = setup(history, { isSuccess: true, data: { sets: [] } });
  expect(screen.getByRole('status').textContent).toContain('empty');
  const denied = { isError: true, error: new ProgressError(401) };
  mocks.useQuery.mockReturnValue(denied);
  view.rerender(<ExerciseProgress accountId="account" exerciseId="bench" />);
  expect(view.container.textContent).toBe('');
  expect(mocks.authFailure).toHaveBeenCalledWith(denied.error);
});
