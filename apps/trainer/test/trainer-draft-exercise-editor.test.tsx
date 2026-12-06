// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { searchTrainerExercises } from '../src/features/training-programs/lib/search-trainer-exercises';
import { writeTrainerDraftExercise } from '../src/features/training-programs/lib/write-trainer-draft-exercise';
import { writeTrainerDraftSet } from '../src/features/training-programs/lib/write-trainer-draft-set';
import { TrainerDraftScheduleEditor } from '../src/features/training-programs/ui/trainer-draft-schedule-editor';
import type { DraftSchedule } from '../src/shared/lib/program-draft-schedule';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('../src/features/training-programs/lib/search-trainer-exercises', () => ({
  searchTrainerExercises: vi.fn(),
}));
vi.mock('../src/features/training-programs/lib/write-trainer-draft-exercise', () => ({
  writeTrainerDraftExercise: vi.fn(),
}));

vi.mock('../src/features/training-programs/lib/write-trainer-draft-set', () => ({
  writeTrainerDraftSet: vi.fn(),
}));

const uuid = (suffix: number) => '123e4567-e89b-42d3-a456-42661417400' + suffix;
const schedule: DraftSchedule = {
  id: uuid(1),
  programId: uuid(2),
  durationWeeks: 1,
  days: [
    {
      id: uuid(3),
      weekNumber: 1,
      dayNumber: 1,
      title: 'Day one',
      notes: null,
      exercises: [
        {
          id: uuid(4),
          exerciseId: uuid(5),
          exerciseNameSnapshot: 'Bench press',
          notes: null,
          sets: [],
        },
      ],
    },
  ],
};

function mount() {
  render(
    <TrainerDraftScheduleEditor initial={schedule} programTitle="Strength" trainerId={uuid(6)} />,
  );
}

describe('Trainer draft exercise editor lifecycle', () => {
  afterEach(() => cleanup());

  it('ignores a previous catalog response after the search input changes', async () => {
    let resolve!: (result: Awaited<ReturnType<typeof searchTrainerExercises>>) => void;
    vi.mocked(searchTrainerExercises).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mount();
    const input = screen.getByRole('searchbox', { name: 'Search the exercise catalog' });
    fireEvent.change(input, { target: { value: 'squat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find exercises' }));
    expect(searchTrainerExercises).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: 'row' } });
    await act(async () => {
      resolve({ items: [{ id: uuid(7), name: 'Stale squat' }], pages: 1 });
    });
    expect(screen.queryByText('Stale squat')).toBeNull();
  });

  it('preserves unsaved notes and blocks a repeated write after an unexpected failure', async () => {
    vi.mocked(writeTrainerDraftExercise).mockRejectedValueOnce(new Error('unexpected'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Edit notes' }));
    const input = screen.getByRole('textbox', { name: 'Exercise notes' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Do not lose this' } });
    const save = screen.getByRole('button', { name: 'Save notes' }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(save);
    });
    expect(input.value).toBe('Do not lose this');
    expect(save.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('may have succeeded');
    expect(screen.getByRole('button', { name: 'Review schedule' })).toBeTruthy();
    fireEvent.click(save);
    expect(writeTrainerDraftExercise).toHaveBeenCalledTimes(1);
  });
  it('blocks other writes while a set is edited and retains values after an uncertain write', async () => {
    vi.mocked(writeTrainerDraftSet).mockResolvedValueOnce({ kind: 'uncertain' });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
    const reps = screen.getByLabelText('Reps (1–1000)') as HTMLInputElement;
    const save = screen.getByRole('button', { name: 'Save set' }) as HTMLButtonElement;
    expect(
      (screen.getByRole('button', { name: 'Remove exercise' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(reps, { target: { value: '0' } });
    fireEvent.click(save);
    expect(writeTrainerDraftSet).not.toHaveBeenCalled();
    fireEvent.change(reps, { target: { value: '8' } });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(writeTrainerDraftSet).toHaveBeenCalledTimes(1);
    expect(reps.value).toBe('8');
    expect(screen.getByRole('alert').textContent).toContain('may have succeeded');
    fireEvent.click(save);
    expect(writeTrainerDraftSet).toHaveBeenCalledTimes(1);
  });
  it('copies only saved day details and selects a free slot without writing', () => {
    mount();
    const copy = screen.getByRole('button', { name: 'Copy day details only' }) as HTMLButtonElement;
    expect(copy.disabled).toBe(false);
    fireEvent.click(copy);
    expect((screen.getByLabelText('Day name') as HTMLInputElement).value).toBe('Day one');
    expect((screen.getByLabelText('Quick schedule slot') as HTMLSelectElement).value).toBe('2');
    expect(screen.queryByRole('region', { name: 'Day exercises' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save day' })).toBeTruthy();
  });
  it('blocks copy while the day has unsaved changes', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Day name'), { target: { value: 'Unsaved' } });
    expect(
      (screen.getByRole('button', { name: 'Copy day details only' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
