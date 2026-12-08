import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { OwnTemplateEditor } from '@features/workouts/ui/own-template-editor';
import {
  writeOwnTemplate,
  type TemplateWriteResult,
} from '@features/workouts/api/write-own-template';
import type { OwnSnapshot } from '@features/workouts/lib/own-template';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@features/workouts/api/write-own-template', () => ({ writeOwnTemplate: vi.fn() }));
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const actor = uuid(1),
  id = uuid(2),
  exerciseId = uuid(3),
  rev = 'a'.repeat(64);
const timestamp = '2026-12-06T10:00:00.000Z';
const snapshot: OwnSnapshot = {
  revision: rev,
  template: {
    id,
    folderId: null,
    title: 'Strength',
    notes: null,
    sortOrder: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    archivedAt: null,
    exercises: [
      {
        id: uuid(4),
        exerciseId,
        exerciseNameSnapshot: 'Bench',
        exerciseTypeSnapshot: 'STRENGTH',
        sortOrder: 0,
        notes: null,
        sets: [
          {
            id: uuid(5),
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
  },
};
function mount() {
  return render(
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>
        <OwnTemplateEditor actorId={actor} initial={snapshot} folderId={null} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}
describe('Own template editor', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it('stages duplicate sets locally and writes once after confirmation', async () => {
    let resolve!: (value: TemplateWriteResult) => void;
    vi.mocked(writeOwnTemplate).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate set' }));
    fireEvent.change(within(screen.getByRole('group', { name: 'Set 2' })).getByLabelText('Reps'), {
      target: { value: '6' },
    });
    expect(writeOwnTemplate).not.toHaveBeenCalled();
    const save = screen.getByRole('button', { name: 'Save template' });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(writeOwnTemplate).toHaveBeenCalledTimes(1);
    expect(
      vi
        .mocked(writeOwnTemplate)
        .mock.calls[0]?.[0].exercises[0]?.sets.map((s) => s.fields.plannedReps),
    ).toEqual(['8', '6']);
    await act(async () =>
      resolve({ kind: 'saved', snapshot: { ...snapshot, revision: 'b'.repeat(64) } }),
    );
    expect(screen.getByRole('status').textContent).toBe('Template saved.');
  });
  it.each(['conflict', 'uncertain'] as const)(
    'retains input and prevents retries after %s',
    async (kind) => {
      vi.mocked(writeOwnTemplate).mockResolvedValueOnce({ kind });
      mount();
      const title = screen.getByLabelText('Template name') as HTMLInputElement;
      fireEvent.change(title, { target: { value: 'Local change' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save template' }));
      });
      expect(title.value).toBe('Local change');
      expect(
        (screen.getByRole('button', { name: 'Save template' }) as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(screen.getByRole('link', { name: 'Review saved state' })).toBeTruthy();
    },
  );
  it('hides private content after authorization loss', async () => {
    vi.mocked(writeOwnTemplate).mockResolvedValueOnce({ kind: 'forbidden' });
    mount();
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Changed' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save template' }));
    });
    expect(screen.queryByLabelText('Template name')).toBeNull();
  });
  it('validates input before writing and allows discard', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));
    expect(writeOwnTemplate).not.toHaveBeenCalled();
    expect(screen.getByText('Invalid set targets.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect((screen.getByLabelText('Reps') as HTMLInputElement).value).toBe('8');
  });
});
