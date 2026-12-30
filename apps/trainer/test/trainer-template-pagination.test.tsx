// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LibraryPage from '../src/app/workspace/templates/page';
import ShareTemplatePage from '../src/app/workspace/templates/[templateId]/share/page';
import IssuedSharesPage from '../src/app/workspace/templates/shares/page';
import { loadTrainerTemplateLibrary } from '../src/shared/api/trainer-template-library';
import {
  loadTemplateShareChoice,
  loadIssuedTemplateShares,
} from '../src/shared/api/trainer-template-sharing';
import { getTrainerCopy } from '../src/shared/i18n/copy';
import { previousTemplatePage } from '../src/shared/lib/template-library';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ cookie: '__Host-sid=opaque' }),
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }));
vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/shared/api/server-capability', () => ({
  verifyTrainerAccess: async () => ({ kind: 'allowed' }),
}));
vi.mock('@/shared/api/trainer-template-library', () => ({ loadTrainerTemplateLibrary: vi.fn() }));
vi.mock('@/shared/api/trainer-template-sharing', () => ({
  loadTemplateShareChoice: vi.fn(),
  loadIssuedTemplateShares: vi.fn(),
}));

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const folderId = uuid(1),
  templateId = uuid(2),
  trainerId = uuid(3),
  relationId = uuid(4);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const folder = {
  id: folderId,
  name: 'Archive folder',
  sortOrder: 0,
  ...times,
  archivedAt: times.updatedAt,
};
const snapshot = {
  summary: {
    id: templateId,
    folderId,
    title: 'Reviewed template',
    notes: null,
    sortOrder: 0,
    ...times,
  },
  revision: 'a'.repeat(64),
  draft: { title: 'Reviewed template', notes: '', exercises: [] },
};
const t = getTrainerCopy('en');
const libraryPath = '/workspace/templates';
const sharePath = libraryPath + '/' + templateId + '/share';
const rows = (total: number, totalPages: number) => ({ data: [], total, totalPages });
const fixtures = [
  { page: 10_000, total: 21, totalPages: 2, previous: 2 },
  { page: 7, total: 1, totalPages: 1, previous: 1 },
  { page: 7, total: 0, totalPages: 0, previous: 1 },
];
function previousHref(name: string) {
  const nav = within(screen.getByRole('navigation', { name }));
  expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
  return nav.getByRole('link', { name: t.previousPage }).getAttribute('href');
}

describe('Trainer template pagination recovery', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it.each(fixtures)(
    'recovers both library axes from page $page with $total items',
    async ({ page, total, totalPages, previous }) => {
      vi.mocked(loadTrainerTemplateLibrary).mockResolvedValue({
        kind: 'ready',
        folder,
        folders: rows(total, totalPages),
        templates: rows(total, totalPages),
      });
      render(
        await LibraryPage({
          searchParams: Promise.resolve({
            folderId,
            folderStatus: 'archived',
            status: 'archived',
            folderPage: String(page),
            page: String(page),
          }),
        }),
      );
      const base = libraryPath + '?folderId=' + folderId + '&folderStatus=archived';
      expect(previousHref(t.templateFolders)).toBe(
        base + (previous > 1 ? '&folderPage=' + previous : '') + '&status=archived&page=' + page,
      );
      expect(previousHref(t.programLibraryPagination)).toBe(
        base +
          '&folderPage=' +
          page +
          '&status=archived' +
          (previous > 1 ? '&page=' + previous : ''),
      );
      if (total > 0) expect(screen.getAllByText(t.templatePageEmpty)).toHaveLength(2);
      else {
        expect(screen.getByText(t.templateFoldersEmpty)).toBeTruthy();
        expect(screen.getByText(t.templateListEmpty)).toBeTruthy();
      }
      expect(loadTrainerTemplateLibrary).toHaveBeenCalledTimes(1);
    },
  );

  it.each(fixtures)(
    'recovers recipient page $page without retaining the selected relationship',
    async ({ page, total, totalPages, previous }) => {
      vi.mocked(loadTemplateShareChoice).mockResolvedValue({
        kind: 'ready',
        snapshot,
        trainerId,
        clients: rows(total, totalPages),
        selection: null,
        selectionUnavailable: true,
      });
      render(
        await ShareTemplatePage({
          params: Promise.resolve({ templateId }),
          searchParams: Promise.resolve({ page: String(page), relationId }),
        }),
      );
      expect(previousHref(t.templateShareClients)).toBe(sharePath + '?page=' + previous);
      expect(screen.getByText(total ? t.clientsPageEmpty : t.templateShareNoClients)).toBeTruthy();
      expect(screen.queryByRole('button', { name: t.templateShare })).toBeNull();
      expect(loadTemplateShareChoice).toHaveBeenCalledTimes(1);
    },
  );

  it.each(fixtures)(
    'recovers issued-share page $page with $total receipts',
    async ({ page, total, totalPages, previous }) => {
      vi.mocked(loadIssuedTemplateShares).mockResolvedValue({
        kind: 'ready',
        trainerId,
        receipts: rows(total, totalPages),
      });
      render(await IssuedSharesPage({ searchParams: Promise.resolve({ page: String(page) }) }));
      expect(previousHref(t.templateIssuedShares)).toBe(libraryPath + '/shares?page=' + previous);
      expect(screen.getByText(total ? t.templatePageEmpty : t.templateShareEmpty)).toBeTruthy();
      expect(screen.queryByRole('button', { name: t.templateShareRevoke })).toBeNull();
      expect(loadIssuedTemplateShares).toHaveBeenCalledTimes(1);
    },
  );

  it('does not render empty pagination landmarks on genuinely empty first pages', async () => {
    vi.mocked(loadTemplateShareChoice).mockResolvedValue({
      kind: 'ready',
      snapshot,
      trainerId,
      clients: rows(0, 0),
      selection: null,
      selectionUnavailable: false,
    });
    render(
      await ShareTemplatePage({
        params: Promise.resolve({ templateId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.queryByRole('navigation', { name: t.templateShareClients })).toBeNull();
    cleanup();
    vi.mocked(loadIssuedTemplateShares).mockResolvedValue({
      kind: 'ready',
      trainerId,
      receipts: rows(0, 0),
    });
    render(await IssuedSharesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole('navigation', { name: t.templateIssuedShares })).toBeNull();
  });

  it.each([
    [2, 3, 1],
    [3, 3, 2],
    [10000, 10000, 9999],
    [10, 0, 1],
  ])('calculates previous for page %i of %i', (page, totalPages, expected) => {
    expect(previousTemplatePage(page, totalPages)).toBe(expected);
  });
});
