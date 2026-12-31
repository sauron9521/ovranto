import type { PropsWithChildren } from 'react';
import { useCreateMultiMobileWorkout } from '@/features/workouts/create';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { IntlProvider } from 'react-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';
import { CreateWorkoutScreen } from '@/screens/workouts/ui/create-workout-screen';
import { OfflineDraftLifecycle } from '@/features/workouts/model/offline-draft-lifecycle';

const owner = '11111111-1111-4111-8111-111111111111';
const exerciseId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const post = vi.fn();
const back = vi.fn();
const signOut = vi.fn();
const grants = { athlete: true, trainer: false, admin: false };
const marker = accountQueryKeys.me(owner);
const client = createMobileQueryClient();
vi.mock('expo-router', () => ({ useRouter: () => ({ back }) }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: owner },
    capabilities: grants,
    signOut,
    getScopedApi: (current: () => boolean) => (current() ? { POST: post } : null),
  }),
}));
vi.mock('@/features/exercises/model/exercises-query', () => ({
  useExercisesQuery: () => ({
    captureSelection: () => () => true,
    data: { pages: [{ data: [{ id: exerciseId, name: 'Bench', isArchived: false }] }] },
    isPending: false,
    isError: false,
    isFetching: false,
    hasNextPage: false,
  }),
}));

beforeEach(() => {
  post.mockReset().mockResolvedValue({ response: { status: 201 }, data: { id, athleteId: owner } });
  back.mockReset();
  signOut.mockReset();
  onlineManager.setOnline(true);
  client.setQueryData(marker, { id: owner });
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
});

async function open(locale: 'uk' | 'en' = 'en') {
  const storage = {
    read: vi.fn(async () => null),
    write: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    prepareVerifiedOwner: vi.fn(async () => undefined),
    purgePersistedOwner: vi.fn(async () => undefined),
  };
  const lifecycle = new OfflineDraftLifecycle(storage);
  await lifecycle.verified(owner, grants);
  const view = await render(
    <QueryClientProvider client={client}>
      <IntlProvider locale={locale} messages={getMobileMessages(locale)}>
        <CreateWorkoutScreen lifecycle={lifecycle} />
      </IntlProvider>
    </QueryClientProvider>,
  );
  const submit = () => view.getByTestId('create-workout-submit');
  await waitFor(() => expect(submit().props.accessibilityState.disabled).toBe(false));
  await fireEvent.changeText(view.getByTestId('workout-draft-title-input'), 'Session');
  await fireEvent.press(view.getByTestId('workout-exercise-open'));
  await fireEvent.press(view.getByRole('button', { name: 'Bench' }));
  return { view, submit, storage, press: () => fireEvent.press(submit()) };
}

it('does not queue a create while offline or send on reconnect', async () => {
  const { press, submit, view } = await open();
  await act(async () => onlineManager.setOnline(false));
  await press();
  await act(async () => onlineManager.setOnline(true));
  expect(post).not.toHaveBeenCalled();
  expect(view.getByTestId('workout-draft-title-input').props.value).toBe('Session');
  expect(submit().props.accessibilityState.disabled).toBe(false);
  await press();
  await waitFor(() => expect(back).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledOnce();
});

it('still allows explicit local saving when offline before the first write', async () => {
  const { view, press, storage, submit } = await open('uk');
  await act(async () => onlineManager.setOnline(false));
  expect(view.getByText(/Немає зв’язку/)).toBeTruthy();
  expect(submit().props.accessibilityState.disabled).toBe(true);
  await press();
  await fireEvent.press(view.getByTestId('workout-draft-save'));
  await waitFor(() => expect(storage.write).toHaveBeenCalledOnce());
  await act(async () => onlineManager.setOnline(true));
  expect(post).not.toHaveBeenCalled();
  expect(submit().props.accessibilityState.disabled).toBe(true);
});

it('keeps an unconfirmed write separate from drafts and retries only on explicit press with the same key', async () => {
  const { view, press, storage } = await open();
  post.mockRejectedValueOnce(new Error('private transport details'));
  await press();
  expect(await view.findByText(/Creation is unconfirmed/)).toBeTruthy();
  expect(view.queryByText(/private transport/)).toBeNull();
  expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(true);
  await act(async () => onlineManager.setOnline(false));
  await act(async () => onlineManager.setOnline(true));
  expect(post).toHaveBeenCalledOnce();
  expect(storage.write).not.toHaveBeenCalled();
  expect(back).not.toHaveBeenCalled();
  await press();
  await waitFor(() => expect(back).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(post.mock.calls[0]![1].headers['Idempotency-Key']).toBeTruthy();
  expect(signOut).not.toHaveBeenCalled();
});

it.each([
  [401, 'Your session changed'],
  [403, 'You do not have permission'],
  [409, 'Conflicting data'],
  [422, 'Check the title'],
  [503, 'Server error'],
  [408, 'Creation is unconfirmed'],
] as const)(
  'reports HTTP %i without exposing server details or replaying',
  async (status, message) => {
    const { view, press, submit } = await open();
    post.mockResolvedValueOnce({ response: { status }, error: { message: 'private body' } });
    await press();
    await waitFor(() => expect(view.getByRole('alert').props.children).toContain(message));
    expect(view.queryByText(/private body/)).toBeNull();
    expect(submit().props.accessibilityState.disabled).toBe(false);
    expect(post).toHaveBeenCalledOnce();
    expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    expect(back).not.toHaveBeenCalled();
  },
);

it('keeps edits enabled while throttled and does not submit when the wait ends', async () => {
  const { view, press, submit } = await open('uk');
  post.mockResolvedValueOnce({
    response: { status: 429, headers: new Headers({ 'Retry-After': '1' }) },
  });
  await press();
  expect(await view.findByText(/Повторіть вручну через 1 с/)).toBeTruthy();
  expect(submit().props.accessibilityState.disabled).toBe(true);
  expect(view.getByTestId('workout-draft-title-input').props.editable).toBe(true);
  await press();
  expect(post).toHaveBeenCalledOnce();
  await waitFor(() => expect(submit().props.accessibilityState.disabled).toBe(false), {
    timeout: 3500,
  });
  expect(post).toHaveBeenCalledOnce();
  expect(back).not.toHaveBeenCalled();
  await press();
  await waitFor(() => expect(back).toHaveBeenCalledOnce());
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
});

it.each([
  ['invalid', 60],
  ['999999999', 86400],
] as const)('bounds a %s Retry-After header', async (header, seconds) => {
  const { view, press, submit } = await open();
  post.mockResolvedValueOnce({
    response: { status: 429, headers: new Headers({ 'Retry-After': header }) },
  });
  await press();
  expect(
    await view.findByText('Too many requests. Try again manually in ' + seconds + ' s.'),
  ).toBeTruthy();
  expect(submit().props.accessibilityState.disabled).toBe(true);
  expect(post).toHaveBeenCalledOnce();
});

it.each([null, { id, athleteId: 'another' }, { id: 'invalid', athleteId: owner }])(
  'rejects an unverified 201 receipt %j',
  async (data) => {
    const { view, press } = await open();
    post.mockResolvedValueOnce({ response: { status: 201 }, data });
    await press();
    expect(await view.findByText(/Creation is unconfirmed/)).toBeTruthy();
    expect(back).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledOnce();
  },
);

it.each([401, 201])(
  'ignores stale HTTP %i after the same account signs in again',
  async (status) => {
    const { view, press } = await open();
    let finish!: () => void;
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ response: { status }, data: { id, athleteId: owner } });
        }),
    );
    await press();
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    client.removeQueries({ queryKey: marker, exact: true });
    client.setQueryData(marker, { id: owner });
    await act(async () => finish());
    expect(await view.findByText(/Your session changed/)).toBeTruthy();
    expect(back).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  },
);

it('rejects an offline mutation even when the connection returns before the async handler runs', async () => {
  const dispatched = vi.fn();
  const { result } = await renderHook(() => useCreateMultiMobileWorkout(dispatched), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await act(async () => {
    onlineManager.setOnline(false);
    const write = result.current.mutateAsync({
      title: 'Offline',
      exercises: [{ exerciseId, sets: [{ reps: '8', weightKg: '' }] }],
    });
    onlineManager.setOnline(true);
    await expect(write).rejects.toMatchObject({ code: 'offline' });
  });
  expect(dispatched).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it('accepts the HTTP date form of Retry-After', async () => {
  const { view, press, submit } = await open();
  const now = Date.UTC(2026, 11, 14, 5, 0, 0);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    post.mockResolvedValueOnce({
      response: {
        status: 429,
        headers: new Headers({ 'Retry-After': new Date(now + 37000).toUTCString() }),
      },
    });
    await press();
    expect(await view.findByText(/manually in 37 s/)).toBeTruthy();
    expect(submit().props.accessibilityState.disabled).toBe(true);
    expect(post).toHaveBeenCalledOnce();
  } finally {
    clock.mockRestore();
  }
});
