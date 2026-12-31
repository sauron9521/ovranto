import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { AthleteProgramsList } from '@features/training-programs/ui/athlete-programs-list';
import { TrainerProgramsList } from '@features/training-programs/ui/trainer-programs-list';
import { TrainerAthletesList } from '@features/trainer-athletes/ui/trainer-athletes-list';
import { AthleteAssignmentsListRequestError } from '@features/training-programs/api/athlete-assignments-list-query';
import { TrainerProgramListRequestError } from '@features/training-programs/api/trainer-programs-list-query';
import { TrainerAthleteListRequestError } from '@features/trainer-athletes/api/trainer-athlete-list-query';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  clear: vi.fn(),
  replace: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: mocks.query,
  useQueryClient: () => ({ clear: mocks.clear, invalidateQueries: mocks.invalidate }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('@shared/api/client', () => ({ webApi: {} }));
vi.mock('@features/training-programs/ui/assigned-workout-days', () => ({
  AssignedWorkoutDays: () => null,
}));
vi.mock('@features/trainer-athletes/ui/invite-relationship-form', () => ({
  InviteRelationshipForm: () => null,
}));
vi.mock('@features/trainer-athletes/ui/relationship-actions', () => ({
  RelationshipActions: () => null,
}));

const date = '2026-12-01T12:00:00Z';
const assignments = Array.from({ length: 20 }, (_, i) => ({
  id: 'assignment-' + i,
  status: 'ACTIVE',
  version: {
    title: 'Assignment ' + i,
    version: 1,
    status: 'PUBLISHED',
    description: null,
    durationWeeks: null,
  },
  assignedAt: date,
  trainerAthlete: { status: 'ACTIVE' },
}));
const programs = Array.from({ length: 20 }, (_, i) => ({
  id: 'program-' + i,
  status: 'DRAFT',
  updatedAt: date,
  versions: [
    {
      id: 'version-' + i,
      title: 'Program ' + i,
      version: 1,
      status: 'DRAFT',
      description: null,
      durationWeeks: null,
    },
  ],
}));
const relationships = Array.from({ length: 20 }, (_, i) => ({
  id: 'relationship-' + i,
  status: 'ACTIVE',
  trainerId: 'trainer',
  initiatedById: 'trainer',
  trainer: { email: 'trainer@example.test' },
  athlete: { email: 'athlete-' + i + '@example.test' },
  createdAt: date,
}));
const surfaces = [
  {
    name: 'assignments',
    node: () => <AthleteProgramsList />,
    next: 'Next',
    back: 'Previous',
    stale: 'No assignments on this page. Return to a previous page.',
    empty: 'No assigned programs',
    data: { assignments },
    cleared: { assignments: [] },
    filter: 'ACTIVE',
    key: { status: 'ACTIVE' },
    error: AthleteAssignmentsListRequestError,
  },
  {
    name: 'legacy trainer programs',
    node: () => <TrainerProgramsList />,
    next: 'Далі',
    back: 'Назад',
    stale: 'На цій сторінці немає програм. Поверніться на попередню сторінку.',
    empty: 'Програм не знайдено',
    data: { programs },
    cleared: { programs: [] },
    filter: 'DRAFT',
    key: { status: 'DRAFT' },
    error: TrainerProgramListRequestError,
  },
  ...(['TRAINER', 'ATHLETE'] as const).map((actorRole) => ({
    name: actorRole + ' relationships',
    node: () => <TrainerAthletesList actorRole={actorRole} actorId="actor" />,
    next: 'Далі',
    back: 'Назад',
    stale: 'На цій сторінці немає відносин. Поверніться на попередню сторінку.',
    empty: 'Підопічних не знайдено',
    data: { relationships },
    cleared: { relationships: [] },
    filter: 'ACTIVE',
    key: { actorId: 'actor', actorRole, filter: 'ACTIVE' },
    error: TrainerAthleteListRequestError,
  })),
];
function wrap(node: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
}
function ready(data: object, pages: number, total: number) {
  mocks.query.mockReturnValue({ data: { ...data, pages, total }, refetch: vi.fn() });
}
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

test.each(surfaces)(
  '$name recovers stale page while retaining server filter and auth boundary',
  (surface) => {
    ready(surface.data, 3, 60);
    const view = render(wrap(surface.node()));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: surface.filter } });
    fireEvent.click(screen.getByRole('button', { name: surface.next }));
    fireEvent.click(screen.getByRole('button', { name: surface.next }));
    expect(mocks.query.mock.lastCall?.[0].queryKey[2]).toMatchObject({ ...surface.key, page: 3 });
    ready(surface.cleared, 1, 1);
    view.rerender(wrap(surface.node()));
    expect(screen.getByText(surface.stale)).toBeTruthy();
    expect(screen.queryByText(surface.empty)).toBeNull();
    expect((screen.getByRole('button', { name: surface.next }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: surface.back }));
    expect(mocks.query.mock.lastCall?.[0].queryKey[2]).toMatchObject({ ...surface.key, page: 1 });
    expect(screen.queryByRole('button', { name: surface.back })).toBeNull();
    ready(surface.cleared, 1, 0);
    view.rerender(wrap(surface.node()));
    expect(screen.getByText(surface.empty)).toBeTruthy();
    mocks.query.mockReturnValue({
      isError: true,
      error: new surface.error(401),
      data: { ...surface.data, pages: 1, total: 1 },
    });
    view.rerender(wrap(surface.node()));
    expect(view.container.textContent).toBe('');
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect(mocks.replace).toHaveBeenCalledWith('/login');
    expect(mocks.invalidate).not.toHaveBeenCalled();
  },
);

test.each(surfaces)(
  '$name returns directly to page two after a larger collection shrinks',
  (surface) => {
    ready(surface.data, 5, 100);
    const view = render(wrap(surface.node()));
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: surface.next }));
    ready(surface.cleared, 2, 21);
    view.rerender(wrap(surface.node()));
    expect(screen.queryByText(/(?:Page|Сторінка) 5 (?:of|із) 2/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: surface.back }));
    expect(mocks.query.mock.lastCall?.[0].queryKey[2]).toMatchObject({ page: 2 });
  },
);
