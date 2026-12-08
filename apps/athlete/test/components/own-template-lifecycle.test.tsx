import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import {
  OwnTemplateLifecycle,
  OwnTemplateOrder,
} from '@features/workouts/ui/own-template-lifecycle';
import {
  writeOwnLifecycle,
  writeOwnTemplateOrder,
  type LifecycleResult,
} from '@features/workouts/api/write-own-template-lifecycle';
import type { OwnSnapshot } from '@features/workouts/lib/own-template';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@features/workouts/api/write-own-template-lifecycle', () => ({
  writeOwnLifecycle: vi.fn(),
  writeOwnTemplateOrder: vi.fn(),
}));
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const id = uuid(1),
  folderId = uuid(2),
  otherId = uuid(3);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const summary = { id, folderId, title: 'Strength', notes: null, sortOrder: 0, ...times };
const base: OwnSnapshot = { revision: 'a'.repeat(64), template: { ...summary, exercises: [] } };
const folders = [{ id: folderId, name: 'Strength folder', sortOrder: 0, ...times }];
const rows = [summary, { ...summary, id: otherId, title: 'Second', sortOrder: 1 }];
const confirmed = [
  { ...rows[1]!, sortOrder: 0 },
  { ...rows[0]!, sortOrder: 1 },
];
function mount(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}
function lifecycle() {
  return mount(<OwnTemplateLifecycle snapshot={base} folders={folders} />);
}
function order() {
  return mount(
    <OwnTemplateOrder initial={rows} folderId={folderId} folderName="Strength folder" />,
  );
}
describe('Lifecycle controls', () => {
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
  it('clones only once and links confirmed copy', async () => {
    let resolve!: (value: LifecycleResult) => void;
    vi.mocked(writeOwnLifecycle).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    lifecycle();
    fireEvent.change(screen.getByLabelText('Copy name'), { target: { value: 'Copy' } });
    const button = screen.getByRole('button', { name: 'Clone template' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(writeOwnLifecycle).toHaveBeenCalledExactlyOnceWith(base, {
      kind: 'clone',
      title: 'Copy',
      folderId,
    });
    await act(async () =>
      resolve({
        kind: 'saved',
        snapshot: { ...base, template: { ...base.template, id: otherId } },
      }),
    );
    expect(screen.getByRole('link', { name: 'Open result' }).getAttribute('href')).toBe(
      '/workouts/my-templates/' + otherId,
    );
  });
  it('requires confirmation for move and archive', async () => {
    lifecycle();
    const move = screen.getByRole('button', { name: 'Move template' }) as HTMLButtonElement;
    expect(move.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Destination folder'), { target: { value: '' } });
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(move);
    fireEvent.click(screen.getByRole('button', { name: 'Archive template' }));
    expect(writeOwnLifecycle).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true);
    vi.mocked(writeOwnLifecycle).mockResolvedValueOnce({ kind: 'conflict' });
    await act(async () => {
      fireEvent.click(move);
    });
    expect(writeOwnLifecycle).toHaveBeenCalledExactlyOnceWith(base, {
      kind: 'move',
      folderId: null,
    });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(move.disabled).toBe(true);
  });
  it('hides private source after access loss', async () => {
    vi.mocked(writeOwnLifecycle).mockResolvedValueOnce({ kind: 'forbidden' });
    lifecycle();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive template' }));
    });
    expect(screen.queryByRole('heading', { name: 'Strength' })).toBeNull();
  });
  it('stages local order then saves one exact permutation', async () => {
    vi.mocked(writeOwnTemplateOrder).mockResolvedValueOnce({ kind: 'saved', rows: confirmed });
    order();
    fireEvent.click(screen.getByRole('button', { name: 'Move up: Second' }));
    expect(writeOwnTemplateOrder).not.toHaveBeenCalled();
    const save = screen.getByRole('button', { name: 'Save order' });
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(writeOwnTemplateOrder).toHaveBeenCalledExactlyOnceWith(folderId, rows, [otherId, id]);
    expect(screen.getByRole('status').textContent).toBe('Order saved.');
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });
  it('retains staged order after conflict and requires reload', async () => {
    vi.mocked(writeOwnTemplateOrder).mockResolvedValueOnce({ kind: 'conflict' });
    order();
    fireEvent.click(screen.getByRole('button', { name: 'Move down: Strength' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save order' }));
    });
    expect(screen.getAllByRole('listitem')[0]?.textContent).toContain('Second');
    expect(screen.getByRole('button', { name: 'Reload library' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save order' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
