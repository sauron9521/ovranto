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

  it('rejects a too-short duration before a network request', async () => {
    const { weeks, save } = mount();
    expect(save.disabled).toBe(true);
    fireEvent.change(weeks, { target: { value: '2' } });
    await act(async () => {
      fireEvent.click(save);
    });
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
    await act(async () => {
      fireEvent.click(save);
      fireEvent.submit(save.closest('form')!);
    });
    expect(writeTrainerDraftSettings).toHaveBeenCalledTimes(1);
    expect(save.disabled).toBe(true);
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

  it('rejects invalid schema values and permits correction without losing edits', async () => {
    const { title, weeks, save } = mount();
    fireEvent.change(title, { target: { value: 'x' } });
    fireEvent.change(weeks, { target: { value: '7' } });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(writeTrainerDraftSettings).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.change(title, { target: { value: 'New title' } });
    });
    expect(title.getAttribute('aria-invalid')).toBeNull();
    vi.mocked(writeTrainerDraftSettings).mockResolvedValueOnce({ kind: 'saved' });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(writeTrainerDraftSettings).toHaveBeenCalledExactlyOnceWith(initial, {
      title: 'New title',
      description: 'Original',
      durationWeeks: '7',
    });
  });

  it('clears dirty state when the original raw values are restored', () => {
    const { title, save } = mount();
    fireEvent.change(title, { target: { value: 'New title' } });
    expect(save.disabled).toBe(false);
    fireEvent.change(title, { target: { value: initial.title } });
    expect(save.disabled).toBe(true);
    expect(writeTrainerDraftSettings).not.toHaveBeenCalled();
  });

  it('allows an explicit retry after a rate-limited response', async () => {
    vi.mocked(writeTrainerDraftSettings)
      .mockResolvedValueOnce({ kind: 'rate_limited' })
      .mockResolvedValueOnce({ kind: 'saved' });
    const { title, save } = mount();
    fireEvent.change(title, { target: { value: 'New title' } });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(save.disabled).toBe(false);
    expect(title.value).toBe('New title');
    expect(writeTrainerDraftSettings).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(save);
    });
    expect(writeTrainerDraftSettings).toHaveBeenCalledTimes(2);
    expect(save.disabled).toBe(true);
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
