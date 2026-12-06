// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplateLifecycle } from '../src/features/workout-templates/ui/template-lifecycle';
import { TemplateOrderManager } from '../src/features/workout-templates/ui/template-order-manager';
import {
  writeTemplateLifecycle,
  writeTemplateOrder,
  type LifecycleResult,
} from '../src/features/workout-templates/lib/write-template-lifecycle';
import type { TemplateSnapshot } from '../src/shared/lib/template-editor';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock(
  '../src/features/workout-templates/lib/write-template-lifecycle',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../src/features/workout-templates/lib/write-template-lifecycle')
    >()),
    writeTemplateLifecycle: vi.fn(),
    writeTemplateOrder: vi.fn(),
  }),
);
const id = '123e4567-e89b-42d3-a456-426614174001',
  folderId = '123e4567-e89b-42d3-a456-426614174002',
  otherId = '123e4567-e89b-42d3-a456-426614174003';
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const summary = { id, folderId, title: 'Strength', notes: null, sortOrder: 0, ...times };
const initial: TemplateSnapshot = {
  summary,
  revision: 'a'.repeat(64),
  draft: { title: 'Strength', notes: '', exercises: [] },
};
const folders = [{ id: folderId, name: 'Own folder', sortOrder: 0, ...times }];
const rows = [summary, { ...summary, id: otherId, title: 'Cardio', sortOrder: 1 }];
const confirmed = [
  { ...rows[1]!, sortOrder: 0 },
  { ...rows[0]!, sortOrder: 1 },
];
function mount(value = initial) {
  render(<TemplateLifecycle snapshot={value} folders={folders} />);
}
function mountOrder() {
  render(
    <TemplateOrderManager initial={rows} folderId={folderId} backHref="/workspace/templates" />,
  );
}
describe('Template lifecycle UI', () => {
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
  it('locks clone until canonical confirmation and offers the new detail', async () => {
    let resolve!: (outcome: LifecycleResult) => void;
    vi.mocked(writeTemplateLifecycle).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mount();
    fireEvent.change(screen.getByLabelText('Copy name'), { target: { value: 'New copy' } });
    const clone = screen.getByRole('button', { name: 'Clone template' });
    fireEvent.click(clone);
    fireEvent.click(clone);
    expect(writeTemplateLifecycle).toHaveBeenCalledExactlyOnceWith(initial, {
      kind: 'clone',
      title: 'New copy',
      folderId,
    });
    await act(async () =>
      resolve({ kind: 'saved', snapshot: { ...initial, summary: { ...summary, id: otherId } } }),
    );
    expect(screen.getByRole('link', { name: 'Open result' }).getAttribute('href')).toBe(
      '/workspace/templates/' + otherId,
    );
    expect((clone as HTMLButtonElement).disabled).toBe(true);
  });
  it('requires explicit move and archive confirmation', async () => {
    mount();
    const move = screen.getByRole('button', { name: 'Move template' }) as HTMLButtonElement;
    expect(move.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Destination folder'), { target: { value: '' } });
    expect(move.disabled).toBe(false);
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(move);
    fireEvent.click(screen.getByRole('button', { name: 'Archive template' }));
    expect(writeTemplateLifecycle).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true);
    vi.mocked(writeTemplateLifecycle).mockResolvedValueOnce({
      kind: 'saved',
      snapshot: { ...initial, summary: { ...summary, folderId: null } },
    });
    await act(async () => {
      fireEvent.click(move);
    });
    expect(writeTemplateLifecycle).toHaveBeenCalledExactlyOnceWith(initial, {
      kind: 'move',
      folderId: null,
    });
  });
  it.each(['conflict', 'uncertain'] as const)('blocks another operation after %s', async (kind) => {
    vi.mocked(writeTemplateLifecycle).mockResolvedValueOnce({ kind });
    mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive template' }));
    });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Clone template' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole('button', { name: 'Reload data' })).toBeTruthy();
    expect(writeTemplateLifecycle).toHaveBeenCalledTimes(1);
  });
  it('hides private source after access failure and does not edit archives', async () => {
    vi.mocked(writeTemplateLifecycle).mockResolvedValueOnce({ kind: 'forbidden' });
    mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive template' }));
    });
    expect(screen.queryByRole('heading', { name: 'Strength' })).toBeNull();
    cleanup();
    mount({ ...initial, summary: { ...summary, archivedAt: times.updatedAt } });
    expect(screen.queryByRole('button', { name: 'Clone template' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive template' })).toBeNull();
  });
  it('stages the complete order until explicit save and updates the baseline', async () => {
    vi.mocked(writeTemplateOrder).mockResolvedValueOnce({ kind: 'saved', rows: confirmed });
    mountOrder();
    const save = screen.getByRole('button', { name: 'Save order' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Move up: Cardio' }));
    expect(writeTemplateOrder).not.toHaveBeenCalled();
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      '1. Cardio↑↓',
      '2. Strength↑↓',
    ]);
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(writeTemplateOrder).toHaveBeenCalledExactlyOnceWith(folderId, rows, [otherId, id]);
    expect(screen.getByRole('status').textContent).toBe('Order saved.');
    expect(save.disabled).toBe(true);
  });
  it('preserves staged order on conflict and requires a reload', async () => {
    vi.mocked(writeTemplateOrder).mockResolvedValueOnce({ kind: 'conflict' });
    mountOrder();
    fireEvent.click(screen.getByRole('button', { name: 'Move down: Strength' }));
    const save = screen.getByRole('button', { name: 'Save order' }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(save);
    });
    expect(screen.getAllByRole('listitem')[0]?.textContent).toContain('Cardio');
    expect(save.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Reload data' })).toBeTruthy();
  });
});
