// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrainerDraftSettingsForm } from '../src/features/training-programs/ui/trainer-draft-settings-form';
import {
  writeTrainerDraftSettings,
  type SettingsWriteResult,
} from '../src/features/training-programs/lib/write-trainer-draft-settings';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock(
  '../src/features/training-programs/lib/write-trainer-draft-settings',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../src/features/training-programs/lib/write-trainer-draft-settings')
    >()),
    writeTrainerDraftSettings: vi.fn(),
  }),
);

const initial = {
  id: '123e4567-e89b-42d3-a456-426614174001',
  programId: '123e4567-e89b-42d3-a456-426614174002',
  title: 'Strength',
  description: 'Original',
  durationWeeks: 6,
  lastWorkoutWeek: 3,
};

function mount() {
  render(<TrainerDraftSettingsForm initial={initial} />);
  return {
    title: screen.getByLabelText('Program name') as HTMLInputElement,
    weeks: screen.getByLabelText('Duration in weeks (optional)') as HTMLInputElement,
    save: screen.getByRole('button', { name: 'Save settings' }) as HTMLButtonElement,
  };
}

describe('Trainer draft settings form', () => {
  afterEach(() => cleanup());

  it('rejects a too-short duration before a network request', () => {
    const { weeks, save } = mount();
    expect(save.disabled).toBe(true);
    fireEvent.change(weeks, { target: { value: '2' } });
    fireEvent.click(save);
    expect(screen.getByRole('alert').textContent).toContain('Last scheduled week: 3');
    expect(writeTrainerDraftSettings).not.toHaveBeenCalled();
  });

  it('locks synchronously during a write and offers the confirmed detail link', async () => {
    let resolve!: (result: SettingsWriteResult) => void;
    vi.mocked(writeTrainerDraftSettings).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { title, save } = mount();
    fireEvent.change(title, { target: { value: 'New title' } });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(writeTrainerDraftSettings).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve({ kind: 'saved' });
    });
    expect(screen.getByRole('status').textContent).toContain('Settings saved.');
    expect(screen.getByRole('link', { name: 'Open draft' }).getAttribute('href')).toBe(
      '/workspace/programs/' + initial.programId,
    );
    expect(save.disabled).toBe(true);
  });

  it('preserves input and blocks retries after uncertain writes', async () => {
    vi.mocked(writeTrainerDraftSettings).mockResolvedValueOnce({ kind: 'uncertain' });
    const { title, save } = mount();
    fireEvent.change(title, { target: { value: 'New title' } });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(title.value).toBe('New title');
    expect(save.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('may have succeeded');
    expect(screen.getByRole('button', { name: 'Review settings' })).toBeTruthy();
    fireEvent.click(save);
    expect(writeTrainerDraftSettings).toHaveBeenCalledTimes(1);
  });

  it('hides private fields when access is lost', async () => {
    vi.mocked(writeTrainerDraftSettings).mockResolvedValueOnce({ kind: 'unavailable' });
    const { title, save } = mount();
    fireEvent.change(title, { target: { value: 'New title' } });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(screen.queryByLabelText('Program name')).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to my programs' })).toBeTruthy();
  });
});
