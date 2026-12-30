// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplateEditor } from '../src/features/workout-templates/ui/template-editor';
import {
  writeTemplateContent,
  type TemplateSaveResult,
} from '../src/features/workout-templates/lib/write-template-content';
import { searchTrainerExercises } from '../src/shared/api/search-trainer-exercises';
import { fieldsForSet } from '../src/shared/lib/program-draft-set';
import type { TemplateSnapshot } from '../src/shared/lib/template-editor';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('../src/features/workout-templates/lib/write-template-content', () => ({
  writeTemplateContent: vi.fn(),
}));
vi.mock('../src/shared/api/search-trainer-exercises', () => ({ searchTrainerExercises: vi.fn() }));
const id = '123e4567-e89b-42d3-a456-426614174000',
  exerciseId = '123e4567-e89b-42d3-a456-426614174001';
const initial: TemplateSnapshot = {
  summary: {
    id,
    folderId: null,
    title: 'Strength',
    notes: null,
    sortOrder: 0,
    createdAt: '2026-12-06T10:00:00Z',
    updatedAt: '2026-12-06T10:00:00Z',
    archivedAt: null,
  },
  revision: 'a'.repeat(64),
  draft: {
    title: 'Strength',
    notes: '',
    exercises: [
      {
        key: 'exercise',
        exerciseId,
        name: 'Bench press',
        notes: '',
        sets: [{ key: 'set', fields: { ...fieldsForSet(), plannedReps: '8' } }],
      },
    ],
  },
};
function mount(value: TemplateSnapshot | null = initial) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplateEditor
        trainerId={id}
        initial={value}
        folderId={null}
        backHref="/workspace/templates"
      />
    </QueryClientProvider>,
  );
  return {
    title: screen.getByLabelText('Template name') as HTMLInputElement,
    save: screen.queryByRole('button', { name: 'Save template' }) as HTMLButtonElement | null,
  };
}
describe('Template editor user workflow', () => {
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
  it('keeps exercise and set editing local until one explicit save', async () => {
    let resolve!: (value: TemplateSaveResult) => void;
    vi.mocked(writeTemplateContent).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { save } = mount();
    expect(save?.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate set' }));
    const second = within(screen.getByRole('group', { name: 'Set 2' }));
    fireEvent.change(second.getByLabelText('Reps'), { target: { value: '6' } });
    expect(writeTemplateContent).not.toHaveBeenCalled();
    fireEvent.click(save!);
    fireEvent.click(save!);
    expect(writeTemplateContent).toHaveBeenCalledTimes(1);
    expect(
      vi
        .mocked(writeTemplateContent)
        .mock.calls[0]?.[0].exercises[0]?.sets.map((set) => set.fields.plannedReps),
    ).toEqual(['8', '6']);
    expect(window.confirm).toHaveBeenCalledWith(
      'Saving changes will revoke existing shares of this template. Continue?',
    );
    const submitted = vi.mocked(writeTemplateContent).mock.calls[0]![0];
    await act(async () =>
      resolve({
        kind: 'saved',
        snapshot: { ...initial, revision: 'b'.repeat(64), draft: submitted },
      }),
    );
    expect(screen.getByRole('status').textContent).toContain('Template saved.');
    expect(save?.disabled).toBe(true);
  });
  it.each(['conflict', 'uncertain'] as const)(
    'preserves input and prevents a second write after %s',
    async (kind) => {
      vi.mocked(writeTemplateContent).mockResolvedValueOnce({ kind });
      const { title, save } = mount();
      fireEvent.change(title, { target: { value: 'My local changes' } });
      await act(async () => {
        fireEvent.click(save!);
      });
      expect(title.value).toBe('My local changes');
      expect(save?.disabled).toBe(true);
      expect(screen.getByRole('link', { name: 'Review saved version' }).getAttribute('href')).toBe(
        '/workspace/templates/' + id,
      );
      fireEvent.click(save!);
      expect(writeTemplateContent).toHaveBeenCalledTimes(1);
    },
  );
  it('hides private content after authorization failure', async () => {
    vi.mocked(writeTemplateContent).mockResolvedValueOnce({ kind: 'forbidden' });
    const { title, save } = mount();
    fireEvent.change(title, { target: { value: 'Changed' } });
    await act(async () => {
      fireEvent.click(save!);
    });
    expect(screen.queryByLabelText('Template name')).toBeNull();
  });
  it('rejects invalid set values before sending and allows correction', () => {
    const { save } = mount();
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '0' } });
    fireEvent.click(save!);
    expect(writeTemplateContent).not.toHaveBeenCalled();
    expect(
      screen.getByText('Check the title, notes, set targets and exercise availability.'),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '9' } });
    expect(save?.disabled).toBe(false);
  });
  it('displays archived content without mutation controls', () => {
    const { title, save } = mount({
      ...initial,
      summary: { ...initial.summary, archivedAt: initial.summary.updatedAt },
    });
    expect(title.closest('fieldset')?.disabled).toBe(true);
    expect(save).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add set' })).toBeNull();
    expect(screen.getByText('Archived template — read only.')).toBeTruthy();
  });
  it.each([0, 2])(
    'recovers an exercise search from stale page four (%i pages remain)',
    async (pages) => {
      const search = vi.mocked(searchTrainerExercises);
      for (let page = 1; page <= 3; page++)
        search.mockResolvedValueOnce({
          items: [{ id: exerciseId, name: 'Bench press' }],
          pages: 4,
        });
      mount(null);
      fireEvent.change(screen.getByLabelText('Search the exercise catalog'), {
        target: { value: 'Bench' },
      });
      await act(async () =>
        fireEvent.click(screen.getByRole('button', { name: 'Find exercises' })),
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      search.mockResolvedValueOnce({ items: [], pages });
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      expect(await screen.findByText('No available exercises on this page.')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect(search).toHaveBeenCalledTimes(4);
      search.mockResolvedValueOnce({
        items: pages ? [{ id: exerciseId, name: 'Bench press' }] : [],
        pages,
      });
      fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
      await screen.findByText(pages ? 'Bench press' : 'No available exercises on this page.');
      expect(search).toHaveBeenLastCalledWith('Bench', pages || 1, id, expect.any(AbortSignal));
      expect(search).toHaveBeenCalledTimes(5);
      if (!pages) expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
      expect(writeTemplateContent).not.toHaveBeenCalled();
    },
  );
  it('adds a selected catalog exercise without persisting a workout or template', async () => {
    vi.mocked(searchTrainerExercises).mockResolvedValueOnce({
      items: [{ id: exerciseId, name: 'Bench press' }],
      pages: 1,
    });
    const { title } = mount(null);
    fireEvent.change(title, { target: { value: 'New template' } });
    fireEvent.change(screen.getByLabelText('Search the exercise catalog'), {
      target: { value: 'Bench' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Find exercises' }));
    });
    fireEvent.click(
      within(await screen.findByRole('list', { name: 'Exercise search results' })).getByRole(
        'button',
        {
          name: 'Add',
        },
      ),
    );
    expect(screen.getByRole('heading', { name: '1. Bench press' })).toBeTruthy();
    expect(writeTemplateContent).not.toHaveBeenCalled();
  });
});
