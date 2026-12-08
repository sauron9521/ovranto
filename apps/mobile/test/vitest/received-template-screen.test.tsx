import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, cleanup, act } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import { getFlatMessages } from '@ovranto/i18n';
import {
  ReceivedTemplateScreen,
  ReceivedTemplatesScreen,
} from '@/screens/workouts/ui/received-templates-screen';
import { useReceivedTemplate, useReceivedTemplates } from '@/features/workouts';
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  mutate: vi.fn(),
  refetch: vi.fn(),
  current: vi.fn(() => true),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/features/workouts', () => ({
  useReceivedTemplate: vi.fn(),
  useReceivedTemplates: vi.fn(),
}));
const shareId = '123e4567-e89b-42d3-a456-000000000002',
  revision = 'a'.repeat(64);
const content = {
  shareId,
  revision,
  title: 'Strength',
  notes: 'Plan',
  exercises: [
    {
      id: 'ex',
      exerciseNameSnapshot: 'Bench',
      notes: null,
      sets: [
        {
          id: 'set',
          setNumber: 1,
          setType: 'WORKING',
          plannedReps: 8,
          plannedWeightKg: '62.5',
          plannedDurationSeconds: null,
          plannedDistanceMeters: null,
          restSeconds: 0,
          targetRpe: null,
          targetRir: 0,
          notes: null,
        },
      ],
    },
  ],
};
const query = {
  data: content,
  isSuccess: true,
  isFetching: false,
  isPaused: false,
  isError: false,
  refetch: mocks.refetch,
};
function prepare(overrides: Record<string, unknown> = {}) {
  vi.mocked(useReceivedTemplate).mockReturnValue({
    query,
    scope: { isCurrent: mocks.current },
    mutation: { mutate: mocks.mutate, isPending: false },
    available: true,
    ...overrides,
  } as unknown as ReturnType<typeof useReceivedTemplate>);
}
function tree() {
  return (
    <IntlProvider locale="en" messages={getFlatMessages('en')}>
      <ReceivedTemplateScreen id={shareId} />
    </IntlProvider>
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.current.mockReturnValue(true);
  prepare();
});
afterEach(async () => {
  await cleanup();
});
describe('Received template native screens', () => {
  it('shows reviewed targets, requires confirmation and suppresses duplicate writes', async () => {
    const view = await render(tree());
    expect(view.getByText('Weight (kg): 62.5')).toBeTruthy();
    expect(view.getByText('RIR: 0')).toBeTruthy();
    await fireEvent.press(view.getByTestId('received-template-apply'));
    expect(mocks.mutate).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('received-template-confirm'));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const call = mocks.mutate.mock.calls[0]!;
    expect(call[0]).toBe(revision);
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => {
      call[1].onSuccess({ kind: 'saved', id: 'workout-1' });
      call[1].onSettled();
    });
    await fireEvent.press(view.getByText('Open workout'));
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: '/workouts/[id]',
      params: { id: 'workout-1' },
    });
  });
  it('does not display cached private content offline or after denial', async () => {
    prepare({ available: false });
    const view = await render(tree());
    expect(view.queryByText('Bench')).toBeNull();
    expect(view.queryByTestId('received-template-apply')).toBeNull();
    prepare({ query: { ...query, isError: true, isSuccess: false } });
    await view.rerender(tree());
    expect(view.queryByText('Bench')).toBeNull();
  });
  it('returns to page one when all received templates disappear', async () => {
    let hasShares = true;
    const row = {
      id: shareId,
      trainerId: 'trainer',
      templateId: 'template',
      grantedAt: '2026-12-07T09:00:00.000Z',
      revokedAt: null,
    };
    vi.mocked(useReceivedTemplates).mockImplementation(
      () =>
        ({
          available: true,
          scope: { isCurrent: mocks.current },
          query: {
            ...query,
            data: hasShares ? { data: [row], totalPages: 2 } : { data: [], totalPages: 0 },
          },
        }) as unknown as ReturnType<typeof useReceivedTemplates>,
    );
    const list = (
      <IntlProvider locale="en" messages={getFlatMessages('en')}>
        <ReceivedTemplatesScreen />
      </IntlProvider>
    );
    const view = await render(list);
    await fireEvent.press(view.getByText('Next'));
    expect(useReceivedTemplates).toHaveBeenLastCalledWith(2);

    hasShares = false;
    await view.rerender(
      <IntlProvider locale="en" messages={getFlatMessages('en')}>
        <ReceivedTemplatesScreen />
      </IntlProvider>,
    );

    expect(useReceivedTemplates).toHaveBeenLastCalledWith(1);
    expect(view.getByText('No received templates.')).toBeTruthy();
    expect(view.queryByText('Previous')).toBeNull();
  });

  it('shows only unrevoked receipt links', async () => {
    const row = {
      id: shareId,
      trainerId: 'trainer',
      templateId: 'template',
      grantedAt: '2026-12-07T09:00:00.000Z',
      revokedAt: null,
    };
    vi.mocked(useReceivedTemplates).mockReturnValue({
      available: true,
      scope: { isCurrent: mocks.current },
      query: {
        ...query,
        data: { data: [row, { ...row, id: 'revoked', revokedAt: row.grantedAt }], totalPages: 1 },
      },
    } as unknown as ReturnType<typeof useReceivedTemplates>);
    const view = await render(
      <IntlProvider locale="en" messages={getFlatMessages('en')}>
        <ReceivedTemplatesScreen />
      </IntlProvider>,
    );
    expect(view.getByText('Not revoked')).toBeTruthy();
    expect(view.getByText('Revoked')).toBeTruthy();
    expect(view.queryByTestId('received-template-open-revoked')).toBeNull();
    await fireEvent.press(view.getByTestId('received-template-open-' + shareId));
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: '/workouts/templates/[shareId]',
      params: { shareId },
    });
  });
});
