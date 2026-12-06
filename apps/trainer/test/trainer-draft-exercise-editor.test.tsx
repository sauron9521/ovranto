// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { searchTrainerExercises } from '../src/features/training-programs/lib/search-trainer-exercises';
import { writeTrainerDraftExercise } from '../src/features/training-programs/lib/write-trainer-draft-exercise';
import { TrainerDraftScheduleEditor } from '../src/features/training-programs/ui/trainer-draft-schedule-editor';
import type { DraftSchedule } from '../src/shared/lib/program-draft-schedule';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('../src/features/training-programs/lib/search-trainer-exercises', () => ({
  searchTrainerExercises: vi.fn(),
}));
vi.mock('../src/features/training-programs/lib/write-trainer-draft-exercise', () => ({
  writeTrainerDraftExercise: vi.fn(),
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
          setCount: 0,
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
});
