import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { ExerciseCatalog } from '@features/exercises/ui/exercise-catalog';
import { ExerciseListRequestError } from '@features/exercises/client';
import {
  WorkoutExercisePicker,
  OwnTemplateExercisePicker,
} from '@features/workouts/ui/workout-exercise-picker';
import { AddProgramExerciseForm } from '@features/training-programs/ui/add-program-exercise-form';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  clear: vi.fn(),
  replace: vi.fn(),
  auth: vi.fn(),
  mutate: vi.fn(),
  reset: vi.fn(),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: mocks.query,
  useQueryClient: () => ({ clear: mocks.clear }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('@shared/api/client', () => ({ webApi: {} }));
vi.mock('@shared/api/use-auth-failure', () => ({ useAuthFailure: () => mocks.auth }));
vi.mock('@features/exercises/ui/use-exercise-taxonomy', () => ({
  useExerciseTaxonomy: () => ({
    state: { kind: 'ready', muscleGroups: [], equipment: [] },
    retry: vi.fn(),
  }),
}));
vi.mock('@features/training-programs/api/add-program-exercise-mutation', () => ({
  useAddProgramExerciseMutation: () => ({
    isPending: false,
    mutateAsync: mocks.mutate,
    reset: mocks.reset,
  }),
}));

const items = Array.from({ length: 20 }, (_, i) => ({
  id: '123e4567-e89b-42d3-a456-' + String(i + 1).padStart(12, '0'),
  name: 'Exercise ' + i,
  source: 'GLOBAL',
  createdById: null,
  exerciseType: 'STRENGTH',
  isArchived: false,
  description: null,
  muscleGroups: [],
}));
const select = vi.fn();
const add = vi.fn();
const added = vi.fn();
const cancel = vi.fn();
const surfaces = [
  {
    name: 'catalog',
    node: () => <ExerciseCatalog role="ATHLETE" />,
    next: 'Next',
    back: 'Back',
    empty: 'No exercises found',
  },
  {
    name: 'workout picker',
    node: () => <WorkoutExercisePicker selectedIds={[]} onSelect={select} disabled={false} />,
    next: 'Далі',
    back: 'Назад',
    empty: 'Вправ не знайдено.',
  },
  {
    name: 'own template picker',
    node: () => <OwnTemplateExercisePicker actorId="athlete" disabled={false} onAdd={add} />,
    next: 'Next',
    back: 'Previous',
    empty: 'No eligible exercises found.',
  },
  {
    name: 'legacy program picker',
    node: () => (
      <AddProgramExerciseForm
        programId="program"
        versionId="version"
        workoutId="workout"
        workoutTitle="Day"
        existingExerciseIds={[]}
        onAdded={added}
        onCancel={cancel}
      />
    ),
    next: 'Далі',
    back: 'Назад',
    empty: 'Доступних вправ не знайдено.',
  },
];
function wrap(node: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
}
function ready(pages: number, exercises = items) {
  mocks.query.mockReturnValue({ data: { exercises, total: pages * 20, pages }, refetch: vi.fn() });
}
beforeEach(() => ready(3));
afterEach(cleanup);

test.each(surfaces)(
  '$name returns to the last available page and does not write',
  ({ name, node, next, back, empty }) => {
    const view = render(wrap(node()));
    if (name === 'catalog') {
      fireEvent.change(screen.getByLabelText('Exercise type'), { target: { value: 'STRENGTH' } });
    }
    if (name === 'own template picker') {
      fireEvent.change(screen.getByLabelText('Search exercises'), { target: { value: 'bench' } });
      fireEvent.click(screen.getByRole('button', { name: 'Find exercises' }));
    }
    fireEvent.click(screen.getByRole('button', { name: next }));
    fireEvent.click(screen.getByRole('button', { name: next }));
    ready(1, []);
    view.rerender(wrap(node()));
    expect(screen.getByText('No exercises on this page. Return to a previous page.')).toBeTruthy();
    expect(screen.queryByText(empty)).toBeNull();
    expect((screen.getByRole('button', { name: next }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: back }));
    expect(mocks.query.mock.lastCall?.[0].queryKey[2]).toMatchObject({
      page: 1,
      ...(name === 'catalog' ? { exerciseType: 'STRENGTH' } : {}),
      ...(name === 'own template picker' ? { search: 'bench' } : {}),
    });
    expect(select).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  },
);

test('workout picker clamps a stale page to page two and hides the private list on 401', () => {
  const node = () => <WorkoutExercisePicker selectedIds={[]} onSelect={select} disabled={false} />;
  const view = render(wrap(node()));
  fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
  fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
  ready(2, []);
  view.rerender(wrap(node()));
  expect(screen.queryByText('3 / 2')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(mocks.query.mock.lastCall?.[0].queryKey[2]).toMatchObject({ page: 2 });
  mocks.query.mockReturnValue({
    isError: true,
    error: new ExerciseListRequestError(401),
    data: { exercises: items, pages: 2 },
  });
  view.rerender(wrap(node()));
  expect(view.container.textContent).toBe('');
  expect(mocks.auth).toHaveBeenCalled();
});
