import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { OwnTemplateLibrary } from '@features/workouts/ui/own-template-library';
import { OwnTemplateReview } from '@features/workouts/ui/received-template-review';
import { writeOwnFolder, type FolderResult } from '@features/workouts/api/write-own-folder';
import { applyOwnTemplate } from '@features/workouts/api/apply-received-template';
import type { OwnSnapshot, LibraryQuery } from '@features/workouts/lib/own-template';
import type { OwnLibrary } from '@features/workouts/api/own-template-server';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@features/workouts/api/write-own-folder', () => ({ writeOwnFolder: vi.fn() }));
vi.mock('@features/workouts/api/apply-received-template', async (original) => ({
  ...(await original<typeof import('@features/workouts/api/apply-received-template')>()),
  applyOwnTemplate: vi.fn(),
}));
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const actor = uuid(1),
  id = uuid(2),
  folderId = uuid(3),
  otherId = uuid(4),
  rev = 'a'.repeat(64);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const folder = { id: folderId, name: 'Strength folder', sortOrder: 0, ...times };
const other = { ...folder, id: otherId, name: 'Other', sortOrder: 1 };
const summary = { id, folderId, title: 'Strength', notes: null, sortOrder: 0, ...times };
const query: LibraryQuery = {
  folderId,
  folderStatus: 'active',
  folderPage: 1,
  status: 'active',
  page: 1,
};
const library: OwnLibrary = {
  kind: 'ready',
  folders: { data: [folder, other], total: 2, totalPages: 1 },
  folder,
  templates: { data: [summary], total: 1, totalPages: 1 },
};
const snapshot: OwnSnapshot = {
  revision: rev,
  template: {
    ...summary,
    exercises: [
      {
        id: uuid(5),
        exerciseId: uuid(6),
        exerciseNameSnapshot: 'Bench',
        exerciseTypeSnapshot: 'STRENGTH',
        sortOrder: 0,
        notes: null,
        sets: [
          {
            id: uuid(7),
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
function mount(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}
describe('Own library and application', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it('returns stale archived folders and templates directly to existing pages, preserving filters', () => {
    mount(
      <OwnTemplateLibrary
        query={{ ...query, folderStatus: 'archived', folderPage: 99, status: 'archived', page: 98 }}
        library={{
          ...library,
          folders: { data: [], total: 0, totalPages: 0 },
          templates: { data: [], total: 21, totalPages: 2 },
        }}
      />,
    );
    expect(screen.getAllByText('No items on this page. Return to a previous page.')).toHaveLength(
      2,
    );
    expect(screen.queryByText('No folders.')).toBeNull();
    expect(screen.queryByText('No templates in this folder.')).toBeNull();
    const links = screen
      .getAllByRole('link', { name: 'Previous' })
      .map((link) => new URL(link.getAttribute('href')!, 'http://localhost').searchParams);
    expect(links[0]!.get('folderPage')).toBeNull();
    expect(links[0]!.get('page')).toBe('98');
    expect(links[1]!.get('page')).toBe('2');
    expect(links[1]!.get('folderPage')).toBe('99');
    for (const params of links) {
      expect(params.get('folderId')).toBe(folderId);
      expect(params.get('folderStatus')).toBe('archived');
      expect(params.get('status')).toBe('archived');
    }
  });
  it('creates a folder once and blocks further writes until reload', async () => {
    let resolve!: (value: FolderResult) => void;
    vi.mocked(writeOwnFolder).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mount(<OwnTemplateLibrary query={query} library={library} />);
    fireEvent.change(screen.getByLabelText('Folder name'), { target: { value: 'New folder' } });
    const button = screen.getByRole('button', { name: 'Create folder' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(writeOwnFolder).toHaveBeenCalledExactlyOnceWith({ kind: 'create', name: 'New folder' });
    await act(async () => resolve({ kind: 'saved' }));
    expect(screen.getByRole('status').textContent).toContain('Changes confirmed');
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
  it('confirms archive and preserves conflict state', async () => {
    mount(<OwnTemplateLibrary query={query} library={library} />);
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Archive folder' }));
    expect(writeOwnFolder).not.toHaveBeenCalled();
    vi.mocked(writeOwnFolder).mockResolvedValueOnce({ kind: 'conflict' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive folder' }));
    });
    expect(screen.getByRole('alert').textContent).toContain('contains active templates');
    expect(screen.getByRole('button', { name: 'Reload library' })).toBeTruthy();
  });
  it('sends complete folder permutation and hides private data on denial', async () => {
    vi.mocked(writeOwnFolder).mockResolvedValueOnce({ kind: 'forbidden' });
    mount(<OwnTemplateLibrary query={query} library={library} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Move up: Other' }));
    });
    expect(writeOwnFolder).toHaveBeenCalledExactlyOnceWith({
      kind: 'reorder',
      expectedIds: [folderId, otherId],
      folderIds: [otherId, folderId],
    });
    expect(screen.queryByRole('heading', { name: 'Strength' })).toBeNull();
  });
  it('applies own template and recovers using the same key', async () => {
    vi.mocked(applyOwnTemplate)
      .mockResolvedValueOnce({ kind: 'uncertain' })
      .mockResolvedValueOnce({ kind: 'saved', id: uuid(8) });
    mount(<OwnTemplateReview actorId={actor} snapshot={snapshot} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workout' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry same request' }));
    });
    const calls = vi.mocked(applyOwnTemplate).mock.calls;
    expect(calls[0]).toEqual([actor, id, rev, expect.any(String)]);
    expect(calls[1]).toEqual(calls[0]);
    expect(screen.getByRole('link', { name: 'Open workout' }).getAttribute('href')).toBe(
      '/workouts/' + uuid(8),
    );
  });
  it('does not apply incomplete or archived template', () => {
    mount(
      <OwnTemplateReview
        actorId={actor}
        snapshot={{ ...snapshot, template: { ...snapshot.template, exercises: [] } }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Create workout' })).toBeNull();
    cleanup();
    mount(
      <OwnTemplateReview
        actorId={actor}
        snapshot={{ ...snapshot, template: { ...snapshot.template, archivedAt: times.updatedAt } }}
      />,
    );
    expect(screen.getByText('Archived template is read-only.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create workout' })).toBeNull();
  });
});
