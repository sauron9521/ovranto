import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IntlProvider } from 'react-intl';
import { Alert } from 'react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';
import { OfflineDraftLifecycle } from '@/features/workouts/model/offline-draft-lifecycle';
import type { EncryptedOfflineDraftStorage } from '@/features/workouts/model/encrypted-draft-storage-contract';
import { accountQueryKeys } from '@/shared/api/query-client';
import CreateWorkoutRoute from '@/app/workouts/new';
import { buildMobileMultiWorkoutBody } from '@/features/workouts/lib/create-workout-schema';
import {
  createOfflineWorkoutDraft,
  reserveWorkoutDraft,
} from '@/features/workouts/lib/offline-workout-draft';

import { useExercisesQuery } from '@/features/exercises/model/exercises-query';
import { useCreateMultiMobileWorkout } from '@/features/workouts/model/workout-create';
import {
  CreateWorkoutScreen,
  RepeatWorkoutScreen,
} from '@/screens/workouts/ui/create-workout-screen';

const back = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const scoped = vi.hoisted(() => vi.fn());
vi.mock('expo-crypto', () => ({ randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: '22222222-2222-4222-8222-222222222222' },
    capabilities: { athlete: true, trainer: false, admin: false },
    getScopedApi: scoped,
  }),
}));

const replace = vi.hoisted(() => vi.fn());
const params = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({
  useRouter: () => ({ back, replace }),
  useLocalSearchParams: params,
}));
vi.mock('@/features/exercises/model/exercises-query', () => ({
  useExercisesQuery: vi.fn(),
}));
vi.mock('@/features/workouts/model/workout-create', () => ({
  useCreateMultiMobileWorkout: vi.fn(),
}));

const mutateAsync = vi.fn();
const ownerId = '22222222-2222-4222-8222-222222222222';
const grants = { athlete: true, trainer: false, admin: false };
const exerciseId = '11111111-1111-4111-8111-111111111111';

const renderScreen = (lifecycle?: OfflineDraftLifecycle, locale: 'uk' | 'en' = 'uk') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider locale={locale} messages={getMobileMessages(locale)}>
        <CreateWorkoutScreen lifecycle={lifecycle} />
      </IntlProvider>
    </QueryClientProvider>,
  );

async function draftHarness(initial: string | null = null) {
  let value = initial;
  const storage = {
    read: vi.fn(async () => value),
    write: vi.fn(async (_owner: string, next: string) => {
      value = next;
    }),
    remove: vi.fn(async () => {
      value = null;
    }),
    prepareVerifiedOwner: vi.fn(async () => undefined),
    purgePersistedOwner: vi.fn(async () => {
      value = null;
    }),
  } satisfies EncryptedOfflineDraftStorage;
  const lifecycle = new OfflineDraftLifecycle(storage);
  await lifecycle.verified(ownerId, grants);
  return {
    lifecycle,
    storage,
    get value() {
      return value;
    },
  };
}

const storedForm = {
  title: 'Локальні груди',
  exercises: [{ exerciseId, sets: [{ reps: '12', weightKg: '65' }] }],
};
const persisted = JSON.stringify(createOfflineWorkoutDraft(ownerId, storedForm, 123));

async function confirmAlert() {
  const calls = vi.mocked(Alert.alert).mock.calls;
  await act(async () => calls.at(-1)?.[2]?.[1]?.onPress?.());
}

function prepare() {
  vi.mocked(useExercisesQuery).mockReturnValue({
    captureSelection: () => () => true,
    data: {
      pages: [{ data: [{ id: exerciseId, name: 'Жим лежачи', isArchived: false }] }],
    },
    isPending: false,
    isError: false,
    isFetching: false,
    hasNextPage: false,
  } as unknown as ReturnType<typeof useExercisesQuery>);

  vi.mocked(useCreateMultiMobileWorkout).mockImplementation((onDispatch) => ({
    mutateAsync: async (form) => {
      onDispatch();
      return mutateAsync(form);
    },
    isPending: false,
    limited: false,
    failure: null,
  }));
}

describe('Multi-exercise CreateWorkoutScreen (native)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mutateAsync.mockResolvedValue('workout-created');
    onlineManager.setOnline(true);
    scoped.mockImplementation((guard: () => boolean) => (guard() ? { POST: post } : null));
    post.mockResolvedValue({
      response: { status: 201 },
      data: { id: '33333333-3333-4333-8333-333333333333', athleteId: ownerId },
    });
    prepare();
  });

  it('inserts independent copies of the current inputs before the next set and submits in display order', async () => {
    const view = await renderScreen(undefined, 'en');
    await fireEvent.changeText(view.getByLabelText('Workout title'), 'Intervals');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('workout-set-add-0'));
    await fireEvent.press(view.getByTestId('workout-plan-more-0-0'));
    const source = {
      reps: '',
      weightKg: '2,5',
      durationSeconds: '45',
      distanceMeters: '120,5',
      restSeconds: '0',
      targetRpe: '7,5',
      targetRir: '0',
    };
    for (const [field, value] of Object.entries(source)) {
      await fireEvent.changeText(view.getByTestId('workout-plan-' + field + '-0-0'), value);
    }
    await fireEvent.press(view.getByTestId('workout-plan-more-0-0'));
    await fireEvent.press(view.getByLabelText('Add 3 copies of set 1 in exercise 1'));
    expect(
      view.getByLabelText('Move set 1 of exercise 1 up').props.accessibilityState.disabled,
    ).toBe(true);
    expect(
      view.getByLabelText('Move set 5 of exercise 1 down').props.accessibilityState.disabled,
    ).toBe(true);
    await fireEvent.changeText(view.getByTestId('workout-plan-durationSeconds-0-1'), '90');
    await fireEvent.press(view.getByLabelText('Move set 2 of exercise 1 down'));
    expect(view.getByTestId('workout-plan-durationSeconds-0-2').props.value).toBe('90');
    expect(view.getByTestId('workout-plan-durationSeconds-0-1').props.value).toBe('45');
    expect(mutateAsync).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        title: 'Intervals',
        exercises: [
          {
            exerciseId,
            sets: [
              source,
              source,
              { ...source, durationSeconds: '90' },
              source,
              { reps: '10', weightKg: '' },
            ],
          },
        ],
      }),
    );
  });

  it('keeps nested sets and exercise IDs together across moves, a local save and reopening', async () => {
    const a = { reps: '8', weightKg: '65' };
    const b = { reps: '', weightKg: '', durationSeconds: '30', restSeconds: '0' };
    const c = { reps: '', weightKg: '', distanceMeters: '500' };
    const other = '44444444-4444-4444-8444-444444444444';
    const initial = {
      title: 'Змішане',
      exercises: [
        { exerciseId, sets: [a] },
        { exerciseId: other, sets: [b, c] },
      ],
    };
    const h = await draftHarness(JSON.stringify(createOfflineWorkoutDraft(ownerId, initial, 123)));
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    async function restore(lifecycle: OfflineDraftLifecycle) {
      const view = await renderScreen(lifecycle);
      await fireEvent.press(await view.findByTestId('workout-draft-restore'));
      await confirmAlert();
      await view.findByTestId('workout-draft-send');
      return view;
    }
    try {
      const view = await restore(h.lifecycle);
      await fireEvent.changeText(view.getByTestId('workout-plan-weightKg-0-0'), '70');
      await fireEvent.press(view.getByLabelText('Перемістити вправу 2 вгору'));
      expect(view.getByTestId('workout-plan-weightKg-1-0').props.value).toBe('70');
      await fireEvent.press(view.getByLabelText('Перемістити підхід 2 вправи 1 вгору'));
      await fireEvent.press(view.getByLabelText('Додати 1 копію підходу 1 вправи 1'));
      await fireEvent.changeText(view.getByTestId('workout-plan-distanceMeters-0-1'), '750');
      await fireEvent.press(view.getByLabelText('Додати 2 копії підходу 1 вправи 2'));
      await fireEvent.press(view.getByTestId('workout-set-remove-1-1'));
      await fireEvent.press(view.getByLabelText('Перемістити вправу 1 вниз'));
      await fireEvent.press(view.getByLabelText('Перемістити вправу 1 вниз'));
      await fireEvent.press(view.getByTestId('workout-draft-save'));
      const edited = { ...a, weightKg: '70' };
      await waitFor(() =>
        expect(JSON.parse(h.value!).form).toEqual({
          title: initial.title,
          exercises: [
            { exerciseId: other, sets: [c, { ...c, distanceMeters: '750' }, b] },
            { exerciseId, sets: [edited, edited] },
          ],
        }),
      );
      await view.unmount();
      const reopened = await draftHarness(h.value);
      const next = await restore(reopened.lifecycle);
      expect(next.getByTestId('workout-plan-distanceMeters-0-1').props.value).toBe('750');
      expect(next.getByTestId('workout-plan-restSeconds-0-2').props.value).toBe('0');
      expect(next.getByTestId('workout-plan-weightKg-1-1').props.value).toBe('70');
      expect(post).not.toHaveBeenCalled();
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('only offers copies that fit in the remaining capacity of a restored exercise', async () => {
    const sets = Array.from({ length: 99 }, () => ({ reps: '10', weightKg: '' }));
    const form = { ...storedForm, exercises: [{ exerciseId, sets }] };
    const h = await draftHarness(JSON.stringify(createOfflineWorkoutDraft(ownerId, form, 123)));
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      const view = await renderScreen(h.lifecycle, 'en');
      await fireEvent.press(await view.findByTestId('workout-draft-restore'));
      await confirmAlert();
      const label = 'Add 1 copy of set 99 in exercise 1';
      const copy = await view.findByLabelText(label);
      expect(view.queryByLabelText('Add 2 copies of set 99 in exercise 1')).toBeNull();
      await fireEvent.press(copy);
      expect(view.queryByLabelText(label)).toBeNull();
      expect(view.getByTestId('workout-plan-reps-0-99').props.value).toBe('10');
      expect(view.getByTestId('workout-set-add-0').props.accessibilityState.disabled).toBe(true);
    } finally {
      alert.mockRestore();
    }
  }, 15000);

  it('keeps targets attached to their set when deleting another set and submits without reps', async () => {
    const view = await renderScreen();
    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Інтервали');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('workout-set-add-0'));
    await fireEvent.press(view.getByTestId('workout-plan-more-0-1'));
    const planned = {
      reps: '',
      durationSeconds: '60',
      distanceMeters: '250,5',
      restSeconds: '0',
      targetRpe: '7,5',
      targetRir: '0',
    };
    for (const [field, value] of Object.entries(planned)) {
      await fireEvent.changeText(view.getByTestId('workout-plan-' + field + '-0-1'), value);
    }
    await fireEvent.press(view.getByTestId('workout-set-remove-0-0'));
    expect(view.getByTestId('workout-plan-durationSeconds-0-0').props.value).toBe('60');
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        title: 'Інтервали',
        exercises: [{ exerciseId, sets: [{ ...planned, weightKg: '' }] }],
      }),
    );
  });

  it('keeps a prefilled target editable when replacing its entire value', async () => {
    const view = await renderScreen();
    await fireEvent.press(view.getByTestId('workout-plan-more-0-0'));
    const distance = () => view.getByTestId('workout-plan-distanceMeters-0-0');
    await fireEvent.changeText(distance(), '500');
    await fireEvent.press(view.getByTestId('workout-plan-more-0-0'));
    expect(view.queryByTestId('workout-plan-restSeconds-0-0')).toBeNull();
    await fireEvent.changeText(distance(), '');
    await fireEvent.changeText(distance(), '750');
    expect(distance().props.value).toBe('750');
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('explains invalid targets in English and prevents an empty set from being sent', async () => {
    const view = await renderScreen(undefined, 'en');
    await fireEvent.changeText(view.getByLabelText('Workout title'), 'Intervals');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.changeText(view.getByLabelText('Reps, exercise 1, set 1'), '');
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(view.getByText('Enter reps, time or distance.')).toBeTruthy());
    await fireEvent.press(view.getByTestId('workout-plan-more-0-0'));
    await fireEvent.changeText(view.getByLabelText('Time, s, exercise 1, set 1'), '30');
    await fireEvent.changeText(view.getByTestId('workout-plan-targetRpe-0-0'), '11');
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() =>
      expect(view.getByText('Enter 1–10 with up to one decimal place.')).toBeTruthy(),
    );
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it('restores rich draft targets after a lost response and requires review before same-key retry', async () => {
    const h = await draftHarness();
    const view = await renderScreen(h.lifecycle);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await waitFor(() =>
        expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(
          false,
        ),
      );
      await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Інтервали');
      await fireEvent.press(view.getByTestId('workout-exercise-open'));
      await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
      await fireEvent.press(view.getByTestId('workout-plan-more-0-0'));
      const metrics = {
        durationSeconds: '60',
        distanceMeters: '250,5',
        restSeconds: '0',
        targetRpe: '7,5',
        targetRir: '0',
      };
      for (const [field, value] of Object.entries({ reps: '', ...metrics })) {
        await fireEvent.changeText(view.getByTestId('workout-plan-' + field + '-0-0'), value);
      }
      await fireEvent.press(view.getByTestId('workout-draft-save'));
      await waitFor(() => expect(view.getByTestId('workout-draft-send')).toBeTruthy());
      expect(JSON.parse(h.value!).schemaVersion).toBe(3);
      expect(post).not.toHaveBeenCalled();
      post.mockRejectedValueOnce(new Error('lost'));
      await fireEvent.press(view.getByTestId('workout-draft-send'));
      await confirmAlert();
      await waitFor(() => expect(view.getByText('Повторити надсилання')).toBeTruthy());
      expect(post).toHaveBeenCalledExactlyOnceWith('/v1/workouts', {
        headers: { 'Idempotency-Key': 'draft-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        body: {
          title: 'Інтервали',
          exercises: [
            {
              exerciseId,
              sets: [
                {
                  setType: 'WORKING',
                  plannedDurationSeconds: 60,
                  plannedDistanceMeters: 250.5,
                  restSeconds: 0,
                  targetRpe: 7.5,
                  targetRir: 0,
                },
              ],
            },
          ],
        },
      });
      await view.unmount();
      const restored = await draftHarness(h.value);
      const next = await renderScreen(restored.lifecycle);
      await waitFor(() => expect(next.getByTestId('workout-draft-restore')).toBeTruthy());
      await fireEvent.press(next.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(next.getByText('Повторити надсилання')).toBeTruthy());
      expect(next.queryByText('Копії')).toBeNull();
      for (const [field, value] of Object.entries(metrics)) {
        const input = next.getByTestId('workout-plan-' + field + '-0-0');
        expect(input.props.value).toBe(value);
        expect(input.props.editable).toBe(false);
      }
      await fireEvent.press(next.getByTestId('workout-draft-send'));
      expect(post).toHaveBeenCalledOnce();
      await confirmAlert();
      await waitFor(() => expect(next.getByText('Тренування створено на сервері.')).toBeTruthy());
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
      expect(JSON.parse(restored.value!).schemaVersion).toBe(3);
    } finally {
      alert.mockRestore();
    }
  });

  it('adds and removes nested exercises and sets without deleting the final item', async () => {
    const view = await renderScreen();

    expect(view.getByRole('button', { name: 'Видалити вправу 1', disabled: true })).toBeTruthy();
    expect(
      view.getByRole('button', { name: 'Прибрати підхід 1 вправи 1', disabled: true }),
    ).toBeTruthy();

    await fireEvent.press(view.getByTestId('workout-set-add-0'));
    expect(view.getByText('Підхід 2')).toBeTruthy();

    await fireEvent.press(view.getByTestId('workout-set-remove-0-1'));
    expect(view.queryByText('Підхід 2')).toBeNull();

    await fireEvent.press(view.getByTestId('workout-exercise-add'));
    expect(view.getByText('Вправа 2')).toBeTruthy();

    await fireEvent.press(view.getByTestId('workout-exercise-remove-1'));
    expect(view.queryByText('Вправа 2')).toBeNull();
  });

  it('submits validated nested form data and navigates only on mutation success', async () => {
    const view = await renderScreen();

    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Спина');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.changeText(view.getByLabelText('Планова вага, вправа 1, підхід 1'), '62,5');
    await fireEvent.press(view.getByTestId('workout-set-add-0'));
    await fireEvent.changeText(view.getByLabelText('Повторення, вправа 1, підхід 2'), '8');
    await fireEvent.press(view.getByTestId('create-workout-submit'));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    expect(mutateAsync).toHaveBeenCalledWith({
      title: 'Спина',
      exercises: [
        {
          exerciseId,
          sets: [
            { reps: '10', weightKg: '62,5' },
            { reps: '8', weightKg: '' },
          ],
        },
      ],
    });
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
  });

  it('keeps the form open on a failed POST and does not navigate', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('Мережа недоступна'));
    const view = await renderScreen();

    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Спина');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    expect(back).not.toHaveBeenCalled();
  });
  it('blocks repeat submission while pending and preserves nested values for a manual retry after failure', async () => {
    let reject: (error: Error) => void = () => undefined;
    mutateAsync.mockReturnValueOnce(
      new Promise<string>((_resolve, fail) => {
        reject = fail;
      }),
    );
    const view = await renderScreen();
    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Груди');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.changeText(view.getByLabelText('Планова вага, вправа 1, підхід 1'), '65');
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    expect(view.getByTestId('create-workout-submit').props.accessibilityState.disabled).toBe(true);
    expect(view.queryByText('Копії')).toBeNull();
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    expect(mutateAsync).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
    await act(async () => reject(new Error('Lost response')));
    await waitFor(() =>
      expect(view.getByTestId('create-workout-submit').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    expect(view.getByLabelText('Назва тренування').props.value).toBe('Груди');
    expect(view.getByLabelText('Планова вага, вправа 1, підхід 1').props.value).toBe('65');
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
    expect(mutateAsync).toHaveBeenCalledTimes(2);
    expect(mutateAsync.mock.calls[1]?.[0]).toEqual(mutateAsync.mock.calls[0]?.[0]);
  });
  it('saves valid data locally, blocks duplicate POST, and requires explicit discard confirmation', async () => {
    const h = await draftHarness();
    const view = await renderScreen(h.lifecycle);
    await waitFor(() =>
      expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(false),
    );
    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Груди');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('workout-draft-save'));
    await waitFor(() =>
      expect(
        view.getByText('Чернетку збережено на пристрої. Не надіслано на сервер.'),
      ).toBeTruthy(),
    );
    expect(JSON.parse(h.value!).form.title).toBe('Груди');
    expect(h.storage.write).toHaveBeenCalledOnce();
    expect(view.getByTestId('create-workout-submit').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    expect(mutateAsync).not.toHaveBeenCalled();
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await fireEvent.press(view.getByTestId('workout-draft-discard'));
      expect(h.storage.remove).not.toHaveBeenCalled();
      await confirmAlert();
      await waitFor(() => expect(view.getByText('Чернетку видалено.')).toBeTruthy());
      expect(h.value).toBeNull();
      expect(view.getByLabelText('Назва тренування').props.value).toBe('');
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('requires explicit restore, clears restored form on lock and never submits it', async () => {
    const h = await draftHarness(persisted);
    const view = await renderScreen(h.lifecycle);
    await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
    expect(view.getByLabelText('Назва тренування').props.value).toBe('');
    expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(true);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      expect(view.getByLabelText('Назва тренування').props.value).toBe('');
      await confirmAlert();
      await waitFor(() =>
        expect(view.getByLabelText('Назва тренування').props.value).toBe(storedForm.title),
      );
      expect(view.getByLabelText('Планова вага, вправа 1, підхід 1').props.value).toBe('65');
      expect(view.getByTestId('create-workout-submit').props.accessibilityState.disabled).toBe(
        true,
      );
      await act(async () => h.lifecycle.lock());
      expect(view.queryByDisplayValue(storedForm.title)).toBeNull();
      await act(async () => {
        await h.lifecycle.verified(ownerId, grants);
      });
      await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
      expect(view.getByLabelText('Назва тренування').props.value).toBe('');
      expect(mutateAsync).not.toHaveBeenCalled();
      expect(h.value).toBe(persisted);
    } finally {
      alert.mockRestore();
    }
  });

  it('does not save an invalid form or send an automatic mutation', async () => {
    const h = await draftHarness();
    const view = await renderScreen(h.lifecycle);
    await waitFor(() =>
      expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(false),
    );
    await fireEvent.press(view.getByTestId('workout-draft-save'));
    await waitFor(() =>
      expect(
        view.getByText('Заповніть назву, вправи та коректні підходи для збереження.'),
      ).toBeTruthy(),
    );
    expect(h.storage.write).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('does not apply a confirmation from the old account generation', async () => {
    const h = await draftHarness(persisted);
    const view = await renderScreen(h.lifecycle);
    await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      await act(async () => {
        h.lifecycle.lock();
        await h.lifecycle.verified(ownerId, grants);
      });
      await confirmAlert();
      expect(view.getByLabelText('Назва тренування').props.value).toBe('');
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('does not convert an uncertain normal POST into a local draft', async () => {
    const h = await draftHarness();
    mutateAsync.mockRejectedValueOnce(new Error('Lost response'));
    const view = await renderScreen(h.lifecycle);
    await waitFor(() =>
      expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(false),
    );
    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Груди');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        view.getByText(
          'Після спроби надсилання збереження чернетки заблоковане, щоб уникнути дублювання.',
        ),
      ).toBeTruthy(),
    );
    await fireEvent.press(view.getByTestId('workout-draft-save'));
    expect(h.storage.write).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it('keeps normal online creation available when encrypted storage is unavailable', async () => {
    const h = await draftHarness();
    h.storage.prepareVerifiedOwner.mockRejectedValueOnce(new Error('native unavailable'));
    await h.lifecycle.verified(ownerId, grants);
    const view = await renderScreen(h.lifecycle);
    expect(view.getByText('Захищене сховище недоступне на цьому пристрої.')).toBeTruthy();
    expect(view.queryByTestId('workout-draft-save')).toBeNull();
    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Груди');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
  });
  it('ignores a pending restore result after a session lock', async () => {
    const h = await draftHarness(persisted);
    const view = await renderScreen(h.lifecycle);
    await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
    let finish: (value: string) => void = () => undefined;
    h.storage.read.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(h.storage.read).toHaveBeenCalledTimes(2));
      await act(async () => {
        h.lifecycle.lock();
        finish(persisted);
      });
      expect(view.queryByDisplayValue(storedForm.title)).toBeNull();
      expect(view.getByLabelText('Назва тренування').props.value).toBe('');
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('blocks POST after an uncertain local save until explicit discard clears the bound form', async () => {
    const h = await draftHarness();
    h.storage.write.mockRejectedValueOnce(new Error('private storage error'));
    const view = await renderScreen(h.lifecycle);
    await waitFor(() =>
      expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(false),
    );
    await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Груди');
    await fireEvent.press(view.getByTestId('workout-exercise-open'));
    await fireEvent.press(view.getByRole('button', { name: 'Жим лежачи' }));
    await fireEvent.press(view.getByTestId('workout-draft-save'));
    await waitFor(() => expect(view.getByTestId('workout-draft-retry')).toBeTruthy());
    expect(view.queryByText('private storage error')).toBeNull();
    expect(view.getByTestId('create-workout-submit').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('workout-draft-retry'));
    await waitFor(() => expect(view.getByText('Збереженої чернетки немає.')).toBeTruthy());
    expect(view.getByTestId('create-workout-submit').props.accessibilityState.disabled).toBe(true);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await fireEvent.press(view.getByTestId('workout-draft-discard'));
      await confirmAlert();
      await waitFor(() => expect(view.getByLabelText('Назва тренування').props.value).toBe(''));
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });
  it('sends a saved reviewed form only after confirmation, retains receipt and clears without another POST', async () => {
    const h = await draftHarness(persisted);
    const view = await renderScreen(h.lifecycle);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(view.getByTestId('workout-draft-send')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-send'));
      expect(post).not.toHaveBeenCalled();
      await confirmAlert();
      await waitFor(() => expect(view.getByText('Тренування створено на сервері.')).toBeTruthy());
      expect(post).toHaveBeenCalledExactlyOnceWith('/v1/workouts', {
        headers: { 'Idempotency-Key': 'draft-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        body: {
          title: storedForm.title,
          exercises: [
            { exerciseId, sets: [{ setType: 'WORKING', plannedReps: 12, plannedWeightKg: 65 }] },
          ],
        },
      });
      expect(JSON.parse(h.value!).state).toBe('SUBMISSION_ACKNOWLEDGED');
      expect(view.queryByTestId('workout-draft-send')).toBeNull();
      expect(h.storage.remove).not.toHaveBeenCalled();
      await fireEvent.press(view.getByTestId('workout-draft-clear'));
      await confirmAlert();
      await waitFor(() => expect(view.getByText('Локальну чернетку очищено.')).toBeTruthy());
      expect(h.value).toBeNull();
      expect(post).toHaveBeenCalledOnce();
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('reopens an ambiguous submission and explicitly retries the exact key/body', async () => {
    const h = await draftHarness(persisted);
    post.mockRejectedValueOnce(new Error('lost response'));
    const view = await renderScreen(h.lifecycle);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(view.getByTestId('workout-draft-send')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-send'));
      await confirmAlert();
      await waitFor(() => expect(view.getByText('Повторити надсилання')).toBeTruthy());
      expect(JSON.parse(h.value!).state).toBe('SUBMISSION_PENDING');
      expect(post).toHaveBeenCalledOnce();
      expect(view.getByLabelText('Назва тренування').props.editable).toBe(false);
      expect(view.queryByTestId('workout-draft-discard')).toBeNull();
      await view.unmount();
      const reopened = await draftHarness(h.value);
      const next = await renderScreen(reopened.lifecycle);
      await waitFor(() => expect(next.getByTestId('workout-draft-restore')).toBeTruthy());
      expect(next.queryByTestId('workout-draft-send')).toBeNull();
      await fireEvent.press(next.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(next.getByText('Повторити надсилання')).toBeTruthy());
      expect(post).toHaveBeenCalledOnce();
      await fireEvent.press(next.getByTestId('workout-draft-send'));
      await confirmAlert();
      await waitFor(() => expect(next.getByText('Тренування створено на сервері.')).toBeTruthy());
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    } finally {
      alert.mockRestore();
    }
  });

  it('does not send edited unsaved data or resume automatically on network restoration', async () => {
    const h = await draftHarness(persisted);
    const view = await renderScreen(h.lifecycle);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(view.getByTestId('workout-draft-send')).toBeTruthy());
      await fireEvent.changeText(view.getByLabelText('Назва тренування'), 'Незбережені зміни');
      await fireEvent.press(view.getByTestId('workout-draft-send'));
      await confirmAlert();
      await waitFor(() =>
        expect(
          view.getByText(
            'Не вдалося підтвердити надсилання. Перевірте збережену форму та стан чернетки; автоматичного повтору немає.',
          ),
        ).toBeTruthy(),
      );
      expect(post).not.toHaveBeenCalled();
      await act(async () => onlineManager.setOnline(false));
      expect(view.queryByTestId('workout-draft-send')).toBeNull();
      await act(async () => onlineManager.setOnline(true));
      expect(post).not.toHaveBeenCalled();
      expect(JSON.parse(h.value!).state).toBe('REQUIRES_REVIEW');
    } finally {
      alert.mockRestore();
    }
  });

  it('retries only cleanup after a confirmed submission even if removal made the record unreadable', async () => {
    const h = await draftHarness(persisted);
    const view = await renderScreen(h.lifecycle);
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await waitFor(() => expect(view.getByTestId('workout-draft-restore')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-restore'));
      await confirmAlert();
      await waitFor(() => expect(view.getByTestId('workout-draft-send')).toBeTruthy());
      await fireEvent.press(view.getByTestId('workout-draft-send'));
      await confirmAlert();
      await waitFor(() => expect(view.getByTestId('workout-draft-clear')).toBeTruthy());
      h.storage.remove.mockRejectedValueOnce(new Error('file cleanup failed'));
      await fireEvent.press(view.getByTestId('workout-draft-clear'));
      await confirmAlert();
      await waitFor(() =>
        expect(
          view.getByText(
            'Не вдалося очистити локальну копію. Серверне тренування вже створено. Повторіть лише очищення.',
          ),
        ).toBeTruthy(),
      );
      h.storage.read.mockRejectedValue(new Error('key removed'));
      await fireEvent.press(view.getByTestId('workout-draft-clear'));
      await confirmAlert();
      await waitFor(() => expect(view.getByText('Локальну чернетку очищено.')).toBeTruthy());
      expect(post).toHaveBeenCalledOnce();
      expect(h.storage.remove).toHaveBeenCalledTimes(2);
    } finally {
      alert.mockRestore();
    }
  });
});

describe('Repeat from completed history', () => {
  const id = 'aaaaaaaa-1111-4111-8111-000000000000';
  const second = 'bbbbbbbb-1111-4111-8111-000000000000';
  const key = accountQueryKeys.workoutDetail(ownerId, id);
  const source = {
    id,
    athleteId: ownerId,
    title: 'Intervals',
    status: 'COMPLETED',
    notes: 'private',
    programAssignmentId: 'assignment',
    scheduledAt: '2026-12-13T10:00:00Z',
    exercises: [
      {
        exerciseId: second,
        exerciseNameSnapshot: 'Bike',
        notes: 'coach notes',
        sets: [
          {
            setType: 'WARMUP',
            status: 'SKIPPED',
            plannedDurationSeconds: 60,
            plannedDistanceMeters: '0',
            restSeconds: 0,
            actualDurationSeconds: 120,
          },
          {
            setType: 'WORKING',
            status: 'COMPLETED',
            plannedDistanceMeters: '150.5',
            actualDistanceMeters: '201',
            targetRpe: '7.5',
            targetRir: 0,
            rpe: '9',
            rir: 1,
          },
        ],
      },
      {
        exerciseId,
        exerciseNameSnapshot: 'Bench',
        sets: [
          {
            setType: 'DROP_SET',
            status: 'COMPLETED',
            plannedReps: 8,
            plannedWeightKg: '60.25',
            actualReps: 7,
            actualWeightKg: '65',
            notes: 'private',
            revision: 2,
          },
          { setType: 'AMRAP', status: 'COMPLETED', plannedReps: null, actualReps: 12 },
        ],
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    params.mockReturnValue({ repeatFrom: id });
    mutateAsync.mockResolvedValue('created');
    prepare();
  });

  function open(client: QueryClient, lifecycle?: OfflineDraftLifecycle) {
    return render(
      <QueryClientProvider client={client}>
        <IntlProvider locale="en" messages={getMobileMessages('en')}>
          {lifecycle ? (
            <RepeatWorkoutScreen sourceId={id} ownerId={ownerId} lifecycle={lifecycle} />
          ) : (
            <CreateWorkoutRoute />
          )}
        </IntlProvider>
      </QueryClientProvider>,
    );
  }

  it('prefills only the original plan and preserves edits and set types through explicit creation', async () => {
    const client = new QueryClient();
    client.setQueryData(key, source);
    const view = await open(client);
    expect(view.getByText('Bike')).toBeTruthy();
    expect(view.getByText('Set 1 · Warm-up')).toBeTruthy();
    expect(view.getByTestId('workout-plan-reps-1-1').props.value).toBe('');
    expect(view.getByTestId('workout-plan-weightKg-1-0').props.value).toBe('60.25');
    expect(mutateAsync).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    expect(await view.findByText('Enter reps, time or distance.')).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId('workout-plan-reps-1-1'), '10');
    await fireEvent.changeText(view.getByLabelText('Workout title'), 'New plan');
    await fireEvent.press(view.getByLabelText('Move set 2 of exercise 2 up'));
    await fireEvent.press(view.getByLabelText('Add 1 copy of set 1 in exercise 1'));
    await fireEvent.press(view.getByTestId('create-workout-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    const warmup = {
      setType: 'WARMUP',
      plannedDurationSeconds: 60,
      plannedDistanceMeters: 0,
      restSeconds: 0,
    };
    expect(buildMobileMultiWorkoutBody(mutateAsync.mock.calls[0]![0])).toEqual({
      title: 'New plan',
      exercises: [
        {
          exerciseId: second,
          sets: [
            warmup,
            warmup,
            { setType: 'WORKING', plannedDistanceMeters: 150.5, targetRpe: 7.5, targetRir: 0 },
          ],
        },
        {
          exerciseId,
          sets: [
            { setType: 'AMRAP', plannedReps: 10 },
            { setType: 'DROP_SET', plannedReps: 8, plannedWeightKg: 60.25 },
          ],
        },
      ],
    });
    expect(source.exercises[0]!.sets).toHaveLength(2);
    expect(source.title).toBe('Intervals');
    expect(replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/workouts/[id]',
      params: { id: 'created' },
    });
    expect(back).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { athleteId: 'other' },
    { id: 'other' },
    { status: 'PLANNED' },
    { status: 'CANCELLED' },
    { status: 'IN_PROGRESS' },
    { exercises: [] },
  ])('rejects an unavailable or mismatched source %j', async (patch) => {
    const client = new QueryClient();
    if (patch) client.setQueryData(key, { ...source, ...patch });
    const view = await open(client);
    expect(view.getByRole('alert')).toBeTruthy();
    expect(view.queryByTestId('create-workout-submit')).toBeNull();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('saves a repeat locally and restores the set types independently of the history cache', async () => {
    const client = new QueryClient();
    client.setQueryData(key, source);
    const h = await draftHarness();
    const view = await open(client, h.lifecycle);
    await waitFor(() =>
      expect(view.getByTestId('workout-draft-save').props.accessibilityState.disabled).toBe(false),
    );
    await fireEvent.changeText(view.getByTestId('workout-plan-reps-1-1'), '12');
    await fireEvent.press(view.getByTestId('workout-draft-save'));
    await view.findByTestId('workout-draft-send');
    expect(JSON.parse(h.value!).schemaVersion).toBe(4);
    expect(h.value).not.toContain('private');
    expect(h.value).not.toContain('assignment');
    await view.unmount();
    const restored = await draftHarness(h.value);
    const next = await renderScreen(restored.lifecycle, 'en');
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await fireEvent.press(await next.findByTestId('workout-draft-restore'));
      await confirmAlert();
      expect(await next.findByText('Set 1 · Warm-up')).toBeTruthy();
      expect(next.getByText('Set 1 · Drop set')).toBeTruthy();
      expect(next.getByText('Set 2 · AMRAP')).toBeTruthy();
      expect(next.getByTestId('workout-plan-reps-1-1').props.value).toBe('12');
      expect(post).not.toHaveBeenCalled();
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it.each(['review', 'pending'])(
    'does not overwrite an existing %s draft or issue a POST',
    async (state) => {
      const client = new QueryClient();
      client.setQueryData(key, source);
      const initial =
        state === 'review'
          ? persisted
          : JSON.stringify(
              reserveWorkoutDraft(
                createOfflineWorkoutDraft(ownerId, storedForm),
                'draft-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              ),
            );
      const h = await draftHarness(initial);
      const view = await open(client, h.lifecycle);
      await fireEvent.press(await view.findByText('Manage draft'));
      expect(replace).toHaveBeenCalledExactlyOnceWith('/workouts/new');
      expect(view.queryByTestId('workout-draft-title-input')).toBeNull();
      expect(h.value).toBe(initial);
      expect(h.storage.write).not.toHaveBeenCalled();
      expect(h.storage.remove).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      expect(mutateAsync).not.toHaveBeenCalled();
    },
  );
});
