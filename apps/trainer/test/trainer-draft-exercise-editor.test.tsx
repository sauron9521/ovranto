// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { searchTrainerExercises } from '../src/features/training-programs/lib/search-trainer-exercises';
import { writeTrainerDraftExercise } from '../src/features/training-programs/lib/write-trainer-draft-exercise';
import { writeTrainerDraftContent } from '../src/features/training-programs/lib/write-trainer-draft-content';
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

vi.mock('../src/features/training-programs/lib/write-trainer-draft-content', () => ({
  writeTrainerDraftContent: vi.fn(),
}));

const revision = 'a'.repeat(64);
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
    <TrainerDraftScheduleEditor
      initial={schedule}
      initialRevision={revision}
      programTitle="Strength"
      trainerId={uuid(6)}
    />,
  );
}

describe('Trainer draft exercise editor lifecycle', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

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

  it('stages notes without a write and preserves local values after an uncertain save', async () => {
    vi.mocked(writeTrainerDraftContent).mockResolvedValueOnce({ kind: 'uncertain' });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Edit notes' }));
    const input = screen.getByRole('textbox', { name: 'Exercise notes' });
    fireEvent.change(input, { target: { value: 'Do not lose this' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply notes' }));
    expect(screen.getByText('Do not lose this')).toBeTruthy();
    expect(writeTrainerDraftExercise).not.toHaveBeenCalled();
    expect(writeTrainerDraftContent).not.toHaveBeenCalled();
    const save = screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(screen.getByText('Do not lose this')).toBeTruthy();
    expect(save.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('may have succeeded');
    expect(screen.getByRole('button', { name: 'Review schedule' })).toBeTruthy();
    expect(writeTrainerDraftContent).toHaveBeenCalledTimes(1);
    expect(writeTrainerDraftContent).toHaveBeenCalledWith(
      schedule,
      expect.objectContaining({
        days: [
          expect.objectContaining({
            exercises: [expect.objectContaining({ notes: 'Do not lose this' })],
          }),
        ],
      }),
      'Strength',
      revision,
    );
    fireEvent.click(save);
    expect(writeTrainerDraftContent).toHaveBeenCalledTimes(1);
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
  it('selects only one exercise inspector and retains its identity across a canonical reorder', async () => {
    const initial: DraftSchedule = {
      ...schedule,
      days: [
        {
          ...schedule.days[0]!,
          exercises: [
            schedule.days[0]!.exercises[0]!,
            {
              id: uuid(7),
              exerciseId: uuid(8),
              exerciseNameSnapshot: 'Squat',
              notes: 'Squat notes',
              sets: [],
            },
          ],
        },
      ],
    };
    render(
      <TrainerDraftScheduleEditor
        initial={initial}
        initialRevision={revision}
        programTitle="Strength"
        trainerId={uuid(6)}
      />,
    );
    const panel = screen.getByRole('region', { name: 'Exercise parameters' });
    const bench = screen.getByRole('button', { name: 'Bench press' });
    const squat = screen.getByRole('button', { name: 'Squat' });
    expect(bench.getAttribute('aria-pressed')).toBe('true');
    expect(within(panel).getByRole('group', { name: 'Sets — Bench press' })).toBeTruthy();
    fireEvent.click(squat);
    expect(squat.getAttribute('aria-pressed')).toBe('true');
    expect(within(panel).getByText('Squat notes')).toBeTruthy();
    expect(within(panel).queryByRole('group', { name: 'Sets — Bench press' })).toBeNull();
    vi.mocked(writeTrainerDraftExercise).mockResolvedValueOnce({
      kind: 'saved',
      workoutId: initial.days[0]!.id,
      schedule: {
        ...initial,
        days: [{ ...initial.days[0]!, exercises: [...initial.days[0]!.exercises].reverse() }],
      },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Move up Squat' })));
    expect(squat.getAttribute('aria-pressed')).toBe('true');
    expect(within(panel).getByRole('group', { name: 'Sets — Squat' })).toBeTruthy();
  });
  it('does not switch the inspector while an unsaved set is open', () => {
    const initial: DraftSchedule = {
      ...schedule,
      days: [
        {
          ...schedule.days[0]!,
          exercises: [
            schedule.days[0]!.exercises[0]!,
            {
              id: uuid(7),
              exerciseId: uuid(8),
              exerciseNameSnapshot: 'Squat',
              notes: null,
              sets: [],
            },
          ],
        },
      ],
    };
    render(
      <TrainerDraftScheduleEditor
        initial={initial}
        initialRevision={revision}
        programTitle="Strength"
        trainerId={uuid(6)}
      />,
    );
    const squat = screen.getByRole('button', { name: 'Squat' }) as HTMLButtonElement;
    const panel = screen.getByRole('region', { name: 'Exercise parameters' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add set' }));
    const reps = within(panel).getByLabelText('Reps (1–1000)') as HTMLInputElement;
    fireEvent.change(reps, { target: { value: '9' } });
    expect(squat.disabled).toBe(true);
    fireEvent.click(squat);
    expect(reps.value).toBe('9');
    expect(within(panel).getByRole('group', { name: 'Sets — Bench press' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(squat);
    expect(within(panel).getByRole('group', { name: 'Sets — Squat' })).toBeTruthy();
  });
  it('falls back to the first remaining exercise when the selected row is removed', async () => {
    const initial: DraftSchedule = {
      ...schedule,
      days: [
        {
          ...schedule.days[0]!,
          exercises: [
            schedule.days[0]!.exercises[0]!,
            {
              id: uuid(7),
              exerciseId: uuid(8),
              exerciseNameSnapshot: 'Squat',
              notes: null,
              sets: [],
            },
          ],
        },
      ],
    };
    render(
      <TrainerDraftScheduleEditor
        initial={initial}
        initialRevision={revision}
        programTitle="Strength"
        trainerId={uuid(6)}
      />,
    );
    const squat = screen.getByRole('button', { name: 'Squat' });
    fireEvent.click(squat);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    try {
      vi.mocked(writeTrainerDraftExercise).mockResolvedValueOnce({
        kind: 'saved',
        workoutId: initial.days[0]!.id,
        schedule,
      });
      await act(async () =>
        fireEvent.click(
          within(squat.closest('li')!).getByRole('button', { name: 'Remove exercise' }),
        ),
      );
      expect(screen.getByRole('button', { name: 'Bench press' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(
        within(screen.getByRole('region', { name: 'Exercise parameters' })).getByRole('group', {
          name: 'Sets — Bench press',
        }),
      ).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('accumulates across days, blocks structural writes, and discards only on confirmation', () => {
    const initial: DraftSchedule = {
      ...schedule,
      days: [
        schedule.days[0]!,
        { ...schedule.days[0]!, id: uuid(9), dayNumber: 2, title: 'Day two', exercises: [] },
      ],
    };
    render(
      <TrainerDraftScheduleEditor
        initial={initial}
        initialRevision={revision}
        programTitle="Strength"
        trainerId={uuid(6)}
      />,
    );
    fireEvent.change(screen.getByLabelText('Day name'), { target: { value: 'Edited day one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply day changes' }));
    expect(screen.getByText('Locally changed rows: 1/50')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Remove exercise' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole('button', { name: 'Add set' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: /Day two.*Week 1/ }));
    fireEvent.change(screen.getByLabelText('Day name'), { target: { value: 'Edited day two' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply day changes' }));
    expect(screen.getByText('Locally changed rows: 2/50')).toBeTruthy();
    expect(writeTrainerDraftContent).not.toHaveBeenCalled();
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    try {
      const discard = screen.getByRole('button', { name: 'Discard local changes' });
      fireEvent.click(discard);
      expect(screen.getByText('Locally changed rows: 2/50')).toBeTruthy();
      fireEvent.click(discard);
      expect(screen.getByText('Locally changed rows: 0/50')).toBeTruthy();
      expect((screen.getByLabelText('Day name') as HTMLInputElement).value).toBe('Day two');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
