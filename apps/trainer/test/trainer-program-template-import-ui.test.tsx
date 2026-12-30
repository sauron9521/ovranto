// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainerTemplateImport } from '../src/features/training-programs/ui/trainer-template-import';
import {
  readImportFolders,
  readImportTemplates,
  readImportTemplate,
  TemplateImportReadError,
} from '../src/features/training-programs/lib/read-import-templates';
import { fieldsForSet } from '../src/shared/lib/program-draft-set';
import type { TemplateSnapshot } from '../src/shared/lib/template-editor';
import { templatePageSize } from '../src/shared/lib/template-library';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('../src/features/training-programs/lib/read-import-templates', async (original) => ({
  ...(await original<
    typeof import('../src/features/training-programs/lib/read-import-templates')
  >()),
  readImportFolders: vi.fn(),
  readImportTemplates: vi.fn(),
  readImportTemplate: vi.fn(),
}));
const id = '123e4567-e89b-42d3-a456-426614174001',
  trainerId = '123e4567-e89b-42d3-a456-426614174002',
  folderId = '123e4567-e89b-42d3-a456-426614174003',
  exerciseId = '123e4567-e89b-42d3-a456-426614174004';
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const summary = { id, folderId: null, title: 'Strength', notes: null, sortOrder: 0, ...times };
const snapshot: TemplateSnapshot = {
  summary,
  revision: 'a'.repeat(64),
  draft: {
    title: 'Strength',
    notes: '',
    exercises: [
      {
        key: 'exercise',
        exerciseId,
        name: 'Bench',
        notes: '',
        sets: [
          { key: 'set', fields: { ...fieldsForSet(), plannedReps: '8', plannedWeightKg: '62.5' } },
        ],
      },
    ],
  },
};
const names = new Map([[exerciseId, 'Current bench']]);
const onImport = vi.fn();
async function open() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Choose template' }));
  });
}
async function choose() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Strength$/ }));
  });
}
describe('Program template picker', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(readImportFolders).mockResolvedValue([
      { id: folderId, name: 'Folder', sortOrder: 0, ...times },
    ]);
    vi.mocked(readImportTemplates).mockResolvedValue({ data: [summary], total: 1, totalPages: 1 });
    vi.mocked(readImportTemplate).mockResolvedValue({ snapshot, names });
    onImport.mockReturnValue(true);
  });
  afterEach(cleanup);
  it('loads only on demand, previews reviewed prescription and stages once', async () => {
    render(
      <TrainerTemplateImport
        trainerId={trainerId}
        slots={[2, 8]}
        disabled={false}
        onImport={onImport}
      />,
    );
    expect(readImportFolders).not.toHaveBeenCalled();
    await open();
    await choose();
    expect(screen.getByText(/Current bench/)).toBeTruthy();
    expect(screen.getByText(/62.5 kg/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Destination for copy'), { target: { value: '8' } });
    const stage = screen.getByRole('button', { name: 'Add to draft' });
    fireEvent.click(stage);
    fireEvent.click(stage);
    expect(onImport).toHaveBeenCalledExactlyOnceWith(snapshot, 8, names);
    expect(
      screen.getByText('Template added to the local draft. Save the draft to apply changes.'),
    ).toBeTruthy();
  });
  it('clears selection on folder change and refuses an occupied destination', async () => {
    const { rerender } = render(
      <TrainerTemplateImport
        trainerId={trainerId}
        slots={[2, 8]}
        disabled={false}
        onImport={onImport}
      />,
    );
    await open();
    await choose();
    fireEvent.change(screen.getByLabelText('Destination for copy'), { target: { value: '8' } });
    rerender(
      <TrainerTemplateImport
        trainerId={trainerId}
        slots={[2]}
        disabled={false}
        onImport={onImport}
      />,
    );
    expect((screen.getByLabelText('Destination for copy') as HTMLSelectElement).value).toBe('2');
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Folders'), { target: { value: folderId } });
    });
    expect(screen.queryByRole('button', { name: 'Add to draft' })).toBeNull();
    expect(readImportTemplates).toHaveBeenLastCalledWith(folderId, 1, expect.any(AbortSignal));
  });
  it.each([0, 2])(
    'recovers a shrinking folder from page four to its last reachable page (%i)',
    async (pages) => {
      const list = vi.mocked(readImportTemplates);
      const folderSummary = { ...summary, folderId };
      const total = 3 * templatePageSize + 1;
      list.mockResolvedValueOnce({ data: [summary], total: 1, totalPages: 1 });
      for (let page = 1; page <= 3; page++) {
        const data = Array.from({ length: templatePageSize }, (_, index) => ({
          ...folderSummary,
          id: '123e4567-e89b-42d3-a456-' + String(page * 100 + index).padStart(12, '0'),
          title: `Template ${page}-${index}`,
        }));
        if (page === 3) data[0] = folderSummary;
        list.mockResolvedValueOnce({ data, total, totalPages: 4 });
      }
      vi.mocked(readImportTemplate).mockResolvedValueOnce({
        snapshot: { ...snapshot, summary: folderSummary },
        names,
      });
      render(
        <TrainerTemplateImport
          trainerId={trainerId}
          slots={[2]}
          disabled={false}
          onImport={onImport}
        />,
      );
      await open();
      await act(async () =>
        fireEvent.change(screen.getByLabelText('Folders'), { target: { value: folderId } }),
      );
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Next' })));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Next' })));
      await choose();
      expect(screen.getByRole('button', { name: 'Add to draft' })).toBeTruthy();
      list.mockResolvedValueOnce({
        data: [],
        total: pages ? templatePageSize + 1 : 0,
        totalPages: pages,
      });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Next' })));
      expect(screen.getByText('No items on this page. Return to a previous page.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Add to draft' })).toBeNull();
      expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect(list).toHaveBeenCalledTimes(5);
      list.mockResolvedValueOnce({
        data: pages ? [folderSummary] : [],
        total: pages ? templatePageSize + 1 : 0,
        totalPages: pages,
      });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Previous' })));
      expect(list).toHaveBeenLastCalledWith(folderId, pages || 1, expect.any(AbortSignal));
      expect(list).toHaveBeenCalledTimes(6);
      expect(onImport).not.toHaveBeenCalled();
      if (!pages) expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
    },
  );
  it('hides loaded choices after an authorization failure', async () => {
    vi.mocked(readImportTemplate).mockRejectedValueOnce(new TemplateImportReadError('access'));
    render(
      <TrainerTemplateImport
        trainerId={trainerId}
        slots={[2]}
        disabled={false}
        onImport={onImport}
      />,
    );
    await open();
    await choose();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Strength$/ })).toBeNull();
    expect(onImport).not.toHaveBeenCalled();
  });
  it('does not show a late preview after cancel', async () => {
    let resolve!: (value: { snapshot: TemplateSnapshot; names: Map<string, string> }) => void;
    vi.mocked(readImportTemplate).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(
      <TrainerTemplateImport
        trainerId={trainerId}
        slots={[2]}
        disabled={false}
        onImport={onImport}
      />,
    );
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Strength$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => resolve({ snapshot, names }));
    expect(screen.queryByRole('button', { name: 'Add to draft' })).toBeNull();
    expect(onImport).not.toHaveBeenCalled();
  });
  it('blocks opening when no free days or editor is blocked', () => {
    const { rerender } = render(
      <TrainerTemplateImport
        trainerId={trainerId}
        slots={[]}
        disabled={false}
        onImport={onImport}
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Choose template' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    rerender(
      <TrainerTemplateImport trainerId={trainerId} slots={[2]} disabled onImport={onImport} />,
    );
    expect(
      (screen.getByRole('button', { name: 'Choose template' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(readImportFolders).not.toHaveBeenCalled();
  });
});
