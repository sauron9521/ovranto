import { fireEvent, render } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import { getFlatMessages, type Locale } from '@ovranto/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MobileAccessDeniedError,
  MobileSessionExpiredError,
  MobileReadHttpError,
} from '@/shared/api/api-error-policy';
import { useExerciseProgress } from '@/features/progress/model/exercise-progress-query';
import { ExerciseProgressScreen } from '@/screens/progress/ui/exercise-progress-screen';

vi.mock('@/features/progress/model/exercise-progress-query', () => ({
  useExerciseProgress: vi.fn(),
}));

const refetch = vi.fn();
function prepare(overrides: Record<string, unknown> = {}) {
  vi.mocked(useExerciseProgress).mockReturnValue({
    data: {
      name: 'Жим лежачи',
      completedSets: 5,
      strengthReps: 40,
      strengthVolumeKg: 2100,
      bestWeightKg: 80,
      daily: [{ date: '2026-11-17', workoutCount: 1, bestWeightKg: 80, strengthVolumeKg: 2100 }],
    },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch,
    ...overrides,
  } as unknown as ReturnType<typeof useExerciseProgress>);
}

function screenFor(locale: Locale, id = 'exercise-1') {
  return render(
    <IntlProvider locale={locale} defaultLocale="uk" messages={getFlatMessages(locale)}>
      <ExerciseProgressScreen id={id} />
    </IntlProvider>,
  );
}

describe('ExerciseProgressScreen (native)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prepare();
  });

  it('renders exercise-specific metrics and volume', async () => {
    const view = await screenFor('uk');
    expect(view.getByText('Жим лежачи')).toBeTruthy();
    expect(view.getByText('Найбільша вага: 80 кг')).toBeTruthy();
    expect(view.getByText('Об’єм: 2100 кг')).toBeTruthy();
    expect(useExerciseProgress).toHaveBeenCalledWith('exercise-1', '30d');
  });

  it('renders localized records for English without an extra API request', async () => {
    const view = await screenFor('en');
    expect(view.getByText('Heaviest weight: 80 kg')).toBeTruthy();
    expect(view.getByText('Training days: 1')).toBeTruthy();
    expect(view.getByText(/Highest daily volume: 2100 kg/)).toBeTruthy();
    expect(useExerciseProgress).toHaveBeenCalledWith('exercise-1', '30d');
  });

  it.each([
    new MobileAccessDeniedError(),
    new MobileSessionExpiredError(),
    new MobileReadHttpError(404, 'private'),
  ])('hides cached name and records after %s', async (error) => {
    prepare({ isError: true, error });
    const view = await screenFor('en');
    expect(view.queryByText('Жим лежачи')).toBeNull();
    expect(view.queryByText('Heaviest weight: 80 kg')).toBeNull();
    expect(view.queryByText(/2100 kg/)).toBeNull();
    expect(view.getByTestId('exercise-progress-retry')).toBeTruthy();
  });

  it('keeps cached records on transient failure before revocation', async () => {
    prepare({ isError: true, error: new MobileReadHttpError(503, 'private') });
    const view = await screenFor('en');
    expect(view.getByText('Жим лежачи')).toBeTruthy();
    expect(view.getByText('Heaviest weight: 80 kg')).toBeTruthy();
  });

  it('switches query ranges without changing exercise', async () => {
    const view = await screenFor('uk');
    await fireEvent.press(view.getByTestId('exercise-progress-range-7d'));
    expect(useExerciseProgress).toHaveBeenCalledWith('exercise-1', '7d');
  });

  it('offers a retry after API failure', async () => {
    prepare({ data: undefined, isError: true, error: new Error('Немає зв’язку') });
    const view = await screenFor('uk');
    expect(view.getByText('Не вдалося завантажити статистику. Спробуйте ще раз.')).toBeTruthy();
    expect(view.queryByText('Немає зв’язку')).toBeNull();
    await fireEvent.press(view.getByTestId('exercise-progress-retry'));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('rejects missing route identifiers without displaying a loading spinner', async () => {
    prepare({ data: undefined, isPending: true });
    const view = await screenFor('uk', '');
    expect(view.getByText('Некоректний ідентифікатор вправи.')).toBeTruthy();
    expect(view.queryByLabelText('Завантаження прогресу вправи')).toBeNull();
  });
});
